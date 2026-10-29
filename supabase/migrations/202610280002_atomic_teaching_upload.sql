create or replace function public.create_teaching_document_upload(
  p_title text,
  p_author text,
  p_teaching_date date,
  p_document_type text,
  p_original_storage_key text
)
returns table (document_id uuid, revision_id uuid)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  new_document_id uuid;
  new_revision_id uuid;
begin
  insert into public.teaching_documents default values
  returning id into new_document_id;

  insert into public.teaching_document_revisions (
    document_id,
    revision_number,
    title,
    author,
    teaching_date,
    document_type,
    original_storage_key,
    processing_status,
    approval_status,
    content_hash
  )
  values (
    new_document_id,
    1,
    p_title,
    p_author,
    p_teaching_date,
    p_document_type,
    p_original_storage_key,
    'uploaded',
    'pending',
    null
  )
  returning id into new_revision_id;

  return query select new_document_id, new_revision_id;
end;
$$;

revoke all on function public.create_teaching_document_upload(
  text, text, date, text, text
) from public, anon;
grant execute on function public.create_teaching_document_upload(
  text, text, date, text, text
) to authenticated;
