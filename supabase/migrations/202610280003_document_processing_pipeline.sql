BEGIN;
alter table public.teaching_document_revisions
  add column original_filename text,
  add column extracted_text text,
  add column processing_error text,
  add column processing_started_at timestamptz,
  add column processing_attempts integer not null default 0
    check (processing_attempts >= 0);

update public.teaching_document_revisions
set original_filename = regexp_replace(original_storage_key, '^.*/', '')
where original_filename is null;

update public.teaching_document_revisions
set processing_started_at = updated_at
where processing_status = 'processing';

alter table public.teaching_document_revisions
  alter column original_filename set not null;

alter table public.teaching_document_revisions
  drop constraint if exists teaching_document_revisions_processing_status_check,
  drop constraint if exists teaching_document_revisions_check;

drop trigger if exists teaching_revision_lifecycle
  on public.teaching_document_revisions;

update public.teaching_document_revisions
set processing_status = case
  when approval_status = 'approved' then 'approved'
  when approval_status = 'rejected' then 'rejected'
  when processing_status = 'needs_review' then 'review_required'
  else processing_status
end;

alter table public.teaching_document_revisions
  add constraint teaching_document_revisions_processing_status_check
    check (processing_status in (
      'uploaded',
      'processing',
      'review_required',
      'approved',
      'rejected',
      'failed'
    )),
  add constraint teaching_document_revisions_lifecycle_check
    check (
      (processing_status in ('uploaded', 'processing', 'failed')
        and approval_status = 'pending')
      or (processing_status = 'review_required' and approval_status = 'pending')
      or (processing_status = 'approved' and approval_status = 'approved')
      or (processing_status = 'rejected' and approval_status = 'rejected')
    ),
  add constraint teaching_document_revisions_processing_error_check
    check (
      processing_error is null
      or processing_error in (
        'original_unavailable',
        'invalid_document',
        'unsupported_content',
        'document_too_large',
        'no_extractable_text',
        'extraction_failed'
      )
    ),
  add constraint teaching_document_revisions_extracted_text_check
    check (extracted_text is null or length(extracted_text) <= 2097152),
  add constraint teaching_document_revisions_processing_started_check
    check ((processing_status = 'processing') = (processing_started_at is not null));

create table if not exists public.teaching_document_passages (
  id uuid primary key default gen_random_uuid(),
  revision_id uuid not null
    references public.teaching_document_revisions (id) on delete cascade,
  passage_index integer not null check (passage_index >= 0),
  content text not null check (length(btrim(content)) > 0),
  page_start integer check (page_start is null or page_start > 0),
  page_end integer check (page_end is null or page_end > 0),
  section text,
  structure jsonb not null default '{}'::jsonb
    check (jsonb_typeof(structure) = 'object'),
  created_at timestamptz not null default now(),
  unique (revision_id, passage_index),
  check (page_start is null or page_end is null or page_end >= page_start)
);

alter table public.teaching_document_passages enable row level security;
revoke all on public.teaching_document_passages from anon, authenticated;
grant select, insert, update, delete on public.teaching_document_passages
  to authenticated;

drop policy if exists teaching_passages_admin_access
  on public.teaching_document_passages;
create policy teaching_passages_admin_access
  on public.teaching_document_passages
  for all to authenticated
  using ((select public.is_document_admin()))
  with check ((select public.is_document_admin()));

create or replace function public.enforce_teaching_passage_processing()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  target_revision_id uuid;
  target_status text;
begin
  target_revision_id := case
    when tg_op = 'DELETE' then old.revision_id
    else new.revision_id
  end;
  select processing_status
    into target_status
  from public.teaching_document_revisions
  where id = target_revision_id
  for update;

  if not found then
    if tg_op = 'DELETE' then return old; end if;
    raise exception 'A passage must belong to a processing revision';
  end if;
  if target_status <> 'processing' then
    raise exception 'Passages can only change while their revision is processing';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists teaching_passage_processing
  on public.teaching_document_passages;
create trigger teaching_passage_processing
before insert or update or delete on public.teaching_document_passages
for each row execute function public.enforce_teaching_passage_processing();

create or replace function public.enforce_teaching_revision_lifecycle()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  allowed_transition boolean;
begin
  if tg_op = 'INSERT' then
    if new.processing_status <> 'uploaded'
      or new.approval_status <> 'pending'
      or new.content_hash is not null
      or new.extracted_text is not null
      or new.processing_error is not null
      or new.processing_started_at is not null
      or new.approved_at is not null
      or new.rejected_at is not null then
      raise exception 'New document revisions must begin in uploaded state';
    end if;
    new.updated_at := now();
    return new;
  end if;

  if new.id <> old.id
    or new.document_id <> old.document_id
    or new.revision_number <> old.revision_number
    or new.original_storage_key <> old.original_storage_key
    or new.original_filename <> old.original_filename
    or new.created_at <> old.created_at then
    raise exception 'Document revision identity and original file are immutable';
  end if;

  if old.approval_status <> 'pending'
    and (
      new.title is distinct from old.title
      or new.author is distinct from old.author
      or new.teaching_date is distinct from old.teaching_date
      or new.document_type is distinct from old.document_type
      or new.content_hash is distinct from old.content_hash
      or new.extracted_text is distinct from old.extracted_text
      or new.extraction_warnings is distinct from old.extraction_warnings
    ) then
    raise exception 'Reviewed document revision content and metadata are immutable';
  end if;

  allowed_transition :=
    new.processing_status = old.processing_status
    or (old.processing_status = 'uploaded'
      and new.processing_status in ('processing', 'failed'))
    or (old.processing_status = 'processing'
      and new.processing_status in ('review_required', 'failed'))
    or (old.processing_status = 'failed'
      and new.processing_status = 'processing')
    or (old.processing_status = 'review_required'
      and new.processing_status in ('approved', 'rejected'));

  if not allowed_transition then
    raise exception 'Invalid document lifecycle transition: % -> %',
      old.processing_status, new.processing_status;
  end if;

  if new.content_hash is distinct from old.content_hash
    and not (
      old.content_hash is null
      and old.processing_status = 'processing'
      and new.processing_status = 'review_required'
    ) then
    raise exception 'Document content hash can only be set when processing completes';
  end if;

  if new.processing_status in ('review_required', 'approved')
    and (new.content_hash is null or new.extracted_text is null) then
    raise exception 'Processed document content is required before review';
  end if;

  if new.processing_status = 'review_required'
    and (
      new.approval_status <> 'pending'
      or new.processing_error is not null
    ) then
    raise exception 'A review-required revision must be pending without an error';
  end if;

  if new.processing_status = 'approved'
    and (
      new.approval_status <> 'approved'
      or new.processing_error is not null
    ) then
    raise exception 'Approval must be explicit and follow successful processing';
  end if;

  if new.processing_status = 'rejected'
    and new.approval_status <> 'rejected' then
    raise exception 'Rejection must be explicit';
  end if;

  if new.processing_status = 'failed'
    and (new.approval_status <> 'pending' or new.processing_error is null) then
    raise exception 'A failed revision requires a safe processing error category';
  end if;

  if new.processing_status = 'processing'
    and (
      new.approval_status <> 'pending'
      or new.processing_started_at is null
    ) then
    raise exception 'Only pending revisions can be processed';
  end if;
  if new.processing_status <> 'processing'
    and new.processing_started_at is not null then
    raise exception 'Only processing revisions can have an active processing lease';
  end if;

  if new.approval_status = 'approved'
    and old.approval_status is distinct from 'approved' then
    new.approved_at := now();
  elsif new.approval_status = 'approved' then
    new.approved_at := old.approved_at;
  else
    new.approved_at := null;
  end if;

  if new.approval_status = 'rejected'
    and old.approval_status is distinct from 'rejected' then
    new.rejected_at := now();
  elsif new.approval_status = 'rejected' then
    new.rejected_at := old.rejected_at;
  else
    new.rejected_at := null;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

create trigger teaching_revision_lifecycle
before insert or update on public.teaching_document_revisions
for each row execute function public.enforce_teaching_revision_lifecycle();

create or replace function public.enforce_active_teaching_revision()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.active_revision_id is not null and not exists (
    select 1
    from public.teaching_document_revisions as revision
    where revision.document_id = new.id
      and revision.id = new.active_revision_id
      and revision.processing_status = 'approved'
      and revision.approval_status = 'approved'
      and revision.revision_number = (
        select max(latest.revision_number)
        from public.teaching_document_revisions as latest
        where latest.document_id = new.id
      )
  ) then
    raise exception 'Only the latest approved revision can be active';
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
  if new.processing_status = 'approved'
    and old.processing_status is distinct from 'approved'
    and new.revision_number = (
      select max(latest.revision_number)
      from public.teaching_document_revisions as latest
      where latest.document_id = new.document_id
    ) then
    update public.teaching_documents
    set active_revision_id = new.id,
        updated_at = now()
    where id = new.document_id;
  end if;
  return new;
end;
$$;

drop trigger if exists teaching_revision_activate
  on public.teaching_document_revisions;
create trigger teaching_revision_activate
after update on public.teaching_document_revisions
for each row execute function public.activate_approved_teaching_revision();

drop function if exists public.create_teaching_document_upload(
  text, text, date, text, text
);

create function public.create_teaching_document_upload(
  p_title text,
  p_author text,
  p_teaching_date date,
  p_document_type text,
  p_original_filename text,
  p_original_storage_key text,
  p_document_id uuid default null
)
returns table (document_id uuid, revision_id uuid)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  target_document_id uuid;
  next_revision_number integer;
  new_revision_id uuid;
begin
  if not public.is_document_admin() then
    raise exception 'Administrator access is required';
  end if;
  if p_original_filename is null
    or length(btrim(p_original_filename)) not between 1 and 255
    or position('/' in p_original_filename) > 0
    or position(chr(92) in p_original_filename) > 0
    or p_original_filename ~ '[[:cntrl:]]' then
    raise exception 'A safe original filename is required';
  end if;

  if p_document_id is null then
    insert into public.teaching_documents default values
    returning id into target_document_id;
    next_revision_number := 1;
  else
    select id into target_document_id
    from public.teaching_documents
    where id = p_document_id
    for update;
    if target_document_id is null then
      raise exception 'Teaching document was not found';
    end if;
    select coalesce(max(revision_number), 0) + 1
      into next_revision_number
    from public.teaching_document_revisions
    where document_id = target_document_id;
  end if;

  insert into public.teaching_document_revisions (
    document_id,
    revision_number,
    title,
    author,
    teaching_date,
    document_type,
    original_filename,
    original_storage_key,
    processing_status,
    approval_status,
    content_hash
  )
  values (
    target_document_id,
    next_revision_number,
    p_title,
    p_author,
    p_teaching_date,
    p_document_type,
    p_original_filename,
    p_original_storage_key,
    'uploaded',
    'pending',
    null
  )
  returning id into new_revision_id;

  return query select target_document_id, new_revision_id;
end;
$$;

revoke all on function public.create_teaching_document_upload(
  text, text, date, text, text, text, uuid
) from public, anon;
grant execute on function public.create_teaching_document_upload(
  text, text, date, text, text, text, uuid
) to authenticated;

create or replace function public.claim_teaching_document_processing(
  p_document_id uuid,
  p_revision_id uuid,
  p_retry boolean default false
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  changed_rows integer;
begin
  update public.teaching_document_revisions as revision
  set processing_status = 'processing',
      processing_error = null,
      processing_started_at = now(),
      processing_attempts = revision.processing_attempts + 1
  where revision.id = p_revision_id
    and revision.document_id = p_document_id
    and revision.approval_status = 'pending'
    and (
      (not p_retry and revision.processing_status = 'uploaded')
      or (
        p_retry
        and revision.processing_status = 'failed'
        and revision.processing_error = 'extraction_failed'
      )
      or (
        p_retry
        and revision.processing_status = 'processing'
        and revision.processing_started_at < now() - interval '5 minutes'
      )
    )
    and revision.revision_number = (
      select max(latest.revision_number)
      from public.teaching_document_revisions as latest
      where latest.document_id = p_document_id
    );
  get diagnostics changed_rows = row_count;
  return changed_rows = 1;
end;
$$;

revoke all on function public.claim_teaching_document_processing(
  uuid, uuid, boolean
) from public, anon;
grant execute on function public.claim_teaching_document_processing(
  uuid, uuid, boolean
) to authenticated;

create or replace function public.complete_teaching_document_processing(
  p_document_id uuid,
  p_revision_id uuid,
  p_content_hash text,
  p_extracted_text text,
  p_warnings jsonb,
  p_passages jsonb
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  changed_rows integer;
  current_status text;
  current_approval text;
  current_revision_number integer;
begin
  if p_content_hash !~ '^[0-9a-f]{64}$'
    or p_extracted_text is null
    or length(btrim(p_extracted_text)) = 0
    or length(p_extracted_text) > 2097152
    or jsonb_typeof(p_warnings) <> 'array'
    or jsonb_typeof(p_passages) <> 'array'
    or jsonb_array_length(p_passages) not between 1 and 3000 then
    raise exception 'Processed teaching content failed validation';
  end if;

  select revision.processing_status,
         revision.approval_status,
         revision.revision_number
    into current_status, current_approval, current_revision_number
  from public.teaching_document_revisions as revision
  where revision.id = p_revision_id
    and revision.document_id = p_document_id
  for update;
  if not found
    or current_status <> 'processing'
    or current_approval <> 'pending'
    or current_revision_number <> (
      select max(latest.revision_number)
      from public.teaching_document_revisions as latest
      where latest.document_id = p_document_id
    ) then
    return false;
  end if;

  delete from public.teaching_document_passages
  where revision_id = p_revision_id;

  insert into public.teaching_document_passages (
    revision_id,
    passage_index,
    content,
    page_start,
    page_end,
    section,
    structure
  )
  select
    p_revision_id,
    (passage.value ->> 'passageIndex')::integer,
    passage.value ->> 'passage',
    nullif(passage.value ->> 'pageStart', '')::integer,
    nullif(passage.value ->> 'pageEnd', '')::integer,
    nullif(passage.value ->> 'section', ''),
    coalesce(passage.value -> 'structure', '{}'::jsonb)
  from jsonb_array_elements(p_passages) with ordinality as passage(value, ordinal)
  where (passage.value ->> 'passageIndex')::integer = passage.ordinal - 1
    and length(btrim(passage.value ->> 'passage')) > 0;

  if (select count(*) from public.teaching_document_passages
      where revision_id = p_revision_id) <> jsonb_array_length(p_passages) then
    raise exception 'Processed teaching passages failed validation';
  end if;

  update public.teaching_document_revisions as revision
  set processing_status = 'review_required',
      content_hash = p_content_hash,
      extracted_text = p_extracted_text,
      extraction_warnings = p_warnings,
      processing_error = null,
      processing_started_at = null
  where revision.id = p_revision_id
    and revision.document_id = p_document_id
    and revision.processing_status = 'processing'
    and revision.approval_status = 'pending'
    and revision.revision_number = current_revision_number;
  get diagnostics changed_rows = row_count;
  return changed_rows = 1;
end;
$$;

revoke all on function public.complete_teaching_document_processing(
  uuid, uuid, text, text, jsonb, jsonb
) from public, anon;
grant execute on function public.complete_teaching_document_processing(
  uuid, uuid, text, text, jsonb, jsonb
) to authenticated;

create or replace function public.fail_teaching_document_processing(
  p_document_id uuid,
  p_revision_id uuid,
  p_error text
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  changed_rows integer;
begin
  if p_error not in (
    'original_unavailable',
    'invalid_document',
    'unsupported_content',
    'document_too_large',
    'no_extractable_text',
    'extraction_failed'
  ) then
    raise exception 'Invalid document processing error category';
  end if;

  update public.teaching_document_revisions
  set processing_status = 'failed',
      processing_error = p_error,
      processing_started_at = null
  where id = p_revision_id
    and document_id = p_document_id
    and processing_status = 'processing'
    and approval_status = 'pending';
  get diagnostics changed_rows = row_count;
  return changed_rows = 1;
end;
$$;

revoke all on function public.fail_teaching_document_processing(
  uuid, uuid, text
) from public, anon;
grant execute on function public.fail_teaching_document_processing(
  uuid, uuid, text
) to authenticated;

create or replace function public.review_teaching_document_revision(
  p_document_id uuid,
  p_revision_id uuid,
  p_decision text
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  changed_rows integer;
begin
  if p_decision not in ('approve', 'reject') then
    raise exception 'A valid review decision is required';
  end if;

  update public.teaching_document_revisions as revision
  set processing_status = case
        when p_decision = 'approve' then 'approved'
        else 'rejected'
      end,
      approval_status = case
        when p_decision = 'approve' then 'approved'
        else 'rejected'
      end
  where revision.id = p_revision_id
    and revision.document_id = p_document_id
    and revision.processing_status = 'review_required'
    and revision.approval_status = 'pending'
    and exists (
      select 1
      from public.teaching_document_passages as passage
      where passage.revision_id = revision.id
    )
    and revision.revision_number = (
      select max(latest.revision_number)
      from public.teaching_document_revisions as latest
      where latest.document_id = p_document_id
    );
  get diagnostics changed_rows = row_count;
  return changed_rows = 1;
end;
$$;

revoke all on function public.review_teaching_document_revision(
  uuid, uuid, text
) from public, anon;
grant execute on function public.review_teaching_document_revision(
  uuid, uuid, text
) to authenticated;

create or replace function public.get_active_teaching_passages(
  p_offset integer default 0,
  p_limit integer default 500
)
returns table (
  document_id uuid,
  revision_id uuid,
  revision_number integer,
  title text,
  author text,
  teaching_date date,
  passage_index integer,
  passage text,
  page_start integer,
  page_end integer,
  section text,
  structure jsonb,
  processing_status text,
  approval_status text,
  active_revision_id uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_offset is null
    or p_limit is null
    or p_offset < 0
    or p_limit < 1
    or p_limit > 1000 then
    raise exception 'Invalid teaching passage page';
  end if;

  return query
  select
    document.id,
    revision.id,
    revision.revision_number,
    revision.title,
    revision.author,
    revision.teaching_date,
    passage.passage_index,
    passage.content,
    passage.page_start,
    passage.page_end,
    passage.section,
    passage.structure,
    revision.processing_status,
    revision.approval_status,
    document.active_revision_id
  from public.teaching_documents as document
  join public.teaching_document_revisions as revision
    on revision.id = document.active_revision_id
    and revision.document_id = document.id
  join public.teaching_document_passages as passage
    on passage.revision_id = revision.id
  where revision.processing_status = 'approved'
    and revision.approval_status = 'approved'
  order by document.id, passage.passage_index
  offset p_offset
  limit p_limit;
end;
$$;

revoke all on function public.get_active_teaching_passages(integer, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.get_active_teaching_passages(integer, integer)
  to anon, authenticated;

COMMIT;
