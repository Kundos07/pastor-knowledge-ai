create table if not exists public.document_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.document_admins enable row level security;
revoke all on public.document_admins from anon, authenticated;

create or replace function public.is_document_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.document_admins
    where user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_document_admin() from public, anon;
grant execute on function public.is_document_admin() to authenticated;

create table if not exists public.teaching_documents (
  id uuid primary key default gen_random_uuid(),
  active_revision_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.teaching_document_revisions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.teaching_documents (id),
  revision_number integer not null check (revision_number > 0),
  title text not null check (length(btrim(title)) > 0),
  author text check (author is null or length(btrim(author)) > 0),
  teaching_date date,
  document_type text not null check (length(btrim(document_type)) > 0),
  original_storage_key text not null unique
    check (
      original_storage_key !~ '(^/|(^|/)\.\.?(/|$)|://)'
    ),
  processing_status text not null default 'uploaded'
    check (processing_status in ('uploaded', 'processing', 'needs_review', 'failed')),
  approval_status text not null default 'pending'
    check (approval_status in ('pending', 'approved', 'rejected')),
  content_hash text
    check (content_hash is null or content_hash ~ '^[0-9a-f]{64}$'),
  extraction_warnings jsonb not null default '[]'::jsonb
    check (jsonb_typeof(extraction_warnings) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  approved_at timestamptz,
  rejected_at timestamptz,
  unique (document_id, revision_number),
  unique (document_id, id),
  check (
    (processing_status in ('uploaded', 'processing', 'failed') and approval_status = 'pending')
    or (processing_status = 'needs_review')
  )
);

alter table public.teaching_documents
  add constraint teaching_documents_active_revision_fk
  foreign key (id, active_revision_id)
  references public.teaching_document_revisions (document_id, id)
  deferrable initially deferred;

create index if not exists teaching_document_revisions_status_idx
  on public.teaching_document_revisions (processing_status, approval_status);

create or replace function public.enforce_teaching_revision_lifecycle()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  old_state text;
  new_state text;
begin
  if tg_op = 'INSERT' then
    if new.processing_status <> 'uploaded'
      or new.approval_status <> 'pending'
      or new.content_hash is not null
      or new.approved_at is not null
      or new.rejected_at is not null then
      raise exception 'New document revisions must begin in uploaded state';
    end if;
    new.updated_at := now();
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.id <> old.id
      or new.document_id <> old.document_id
      or new.revision_number <> old.revision_number
      or new.original_storage_key <> old.original_storage_key
      or new.created_at <> old.created_at then
      raise exception 'Document revision identity and original storage key are immutable';
    end if;

    if old.approval_status <> 'pending'
      and (
        new.title is distinct from old.title
        or new.author is distinct from old.author
        or new.teaching_date is distinct from old.teaching_date
        or new.document_type is distinct from old.document_type
        or new.content_hash is distinct from old.content_hash
        or new.extraction_warnings is distinct from old.extraction_warnings
      ) then
      raise exception 'Reviewed document revision metadata and hash are immutable';
    end if;

    if new.content_hash is distinct from old.content_hash
      and not (
        old.content_hash is null
        and old.processing_status = 'processing'
        and new.processing_status = 'needs_review'
      ) then
      raise exception 'Document content hash can only be set when processing completes';
    end if;

    old_state := case
      when old.approval_status = 'approved' then 'approved'
      when old.approval_status = 'rejected' then 'rejected'
      else old.processing_status
    end;
    new_state := case
      when new.approval_status = 'approved' then 'approved'
      when new.approval_status = 'rejected' then 'rejected'
      else new.processing_status
    end;

    if old_state is distinct from new_state and not (
      (old_state = 'uploaded' and new_state in ('processing', 'failed'))
      or (old_state = 'processing' and new_state in ('needs_review', 'failed'))
      or (old_state = 'needs_review' and new_state in ('approved', 'rejected'))
    ) then
      raise exception 'Invalid document lifecycle transition: % -> %', old_state, new_state;
    end if;

    if new.approval_status = 'approved' and new.content_hash is null then
      raise exception 'A document revision requires a content hash before approval';
    end if;
  end if;

  new.updated_at := now();
  if new.approval_status = 'approved'
    and old.approval_status is distinct from 'approved' then
    new.approved_at := now();
  elsif new.approval_status = 'approved' then
    new.approved_at := old.approved_at;
  elsif new.approval_status <> 'approved' then
    new.approved_at := null;
  end if;
  if new.approval_status = 'rejected'
    and old.approval_status is distinct from 'rejected' then
    new.rejected_at := now();
  elsif new.approval_status = 'rejected' then
    new.rejected_at := old.rejected_at;
  elsif new.approval_status <> 'rejected' then
    new.rejected_at := null;
  end if;
  return new;
end;
$$;

create or replace function public.enforce_active_teaching_revision()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.active_revision_id is not null and not exists (
    select 1
    from public.teaching_document_revisions
    where document_id = new.id
      and id = new.active_revision_id
      and approval_status = 'approved'
  ) then
    raise exception 'Only an approved revision can be active';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.activate_approved_teaching_revision()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.approval_status = 'approved'
    and old.approval_status is distinct from 'approved' then
    update public.teaching_documents
    set active_revision_id = new.id,
        updated_at = now()
    where id = new.document_id;
  end if;
  return new;
end;
$$;

drop trigger if exists teaching_revision_lifecycle on public.teaching_document_revisions;
create trigger teaching_revision_lifecycle
before insert or update on public.teaching_document_revisions
for each row execute function public.enforce_teaching_revision_lifecycle();

drop trigger if exists teaching_revision_activate on public.teaching_document_revisions;
create trigger teaching_revision_activate
after update on public.teaching_document_revisions
for each row execute function public.activate_approved_teaching_revision();

drop trigger if exists teaching_document_active_revision on public.teaching_documents;
create trigger teaching_document_active_revision
before insert or update on public.teaching_documents
for each row execute function public.enforce_active_teaching_revision();

alter table public.teaching_documents enable row level security;
alter table public.teaching_document_revisions enable row level security;

revoke all on public.teaching_documents, public.teaching_document_revisions
  from anon, authenticated;
grant select, insert, update on public.teaching_documents,
  public.teaching_document_revisions to authenticated;

drop policy if exists teaching_documents_admin_access on public.teaching_documents;
create policy teaching_documents_admin_access
  on public.teaching_documents
  for all to authenticated
  using ((select public.is_document_admin()))
  with check ((select public.is_document_admin()));

drop policy if exists teaching_revisions_admin_access on public.teaching_document_revisions;
create policy teaching_revisions_admin_access
  on public.teaching_document_revisions
  for all to authenticated
  using ((select public.is_document_admin()))
  with check ((select public.is_document_admin()));

insert into storage.buckets (id, name, public)
values ('teaching-originals', 'teaching-originals', false)
on conflict (id) do nothing;

do $$
begin
  if exists (
    select 1
    from storage.buckets
    where id = 'teaching-originals'
      and public
  ) then
    raise exception 'The teaching-originals storage bucket must remain private';
  end if;
end;
$$;

drop policy if exists teaching_originals_admin_read on storage.objects;
create policy teaching_originals_admin_read
  on storage.objects
  for select to authenticated
  using (
    bucket_id = 'teaching-originals'
    and (select public.is_document_admin())
  );

drop policy if exists teaching_originals_admin_insert on storage.objects;
create policy teaching_originals_admin_insert
  on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'teaching-originals'
    and (select public.is_document_admin())
  );

drop policy if exists teaching_originals_admin_update on storage.objects;
drop policy if exists teaching_originals_admin_delete on storage.objects;
