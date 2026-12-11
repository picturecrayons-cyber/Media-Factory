-- Align evidence-review database enforcement with the assigned reviewer disciplines.
-- This changes Testing/Preview schema only when applied through the PR migration pipeline.
create or replace function public.bridge_enforce_legal_evidence_review_independence()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  reviewer_role text;
  expected_profile_role text;
  document_owner text;
  document_creator text;
  document_uploader text;
begin
  expected_profile_role := case new.reviewer_role
    when 'LEGAL' then 'legal_reviewer'
    when 'RIGHTS' then 'legal_reviewer'
    when 'QC' then 'qc_reviewer'
    when 'DISTRIBUTION' then 'admin'
    else null
  end;

  if expected_profile_role is null then
    raise exception 'Unsupported evidence reviewer discipline';
  end if;

  select p.internal_role into reviewer_role
  from public.bridge_profiles p
  where p.user_id = new.reviewer_user_id
    and p.email_verified = true;

  if reviewer_role is distinct from expected_profile_role then
    raise exception 'A verified reviewer with the assigned evidence discipline is required';
  end if;

  if not exists (
    select 1
    from public.bridge_title_legal_reviewer_assignments a
    where a.title_id = new.title_id
      and a.reviewer_user_id = new.reviewer_user_id
      and a.reviewer_role = new.reviewer_role
      and a.status = 'ACTIVE'
  ) then
    raise exception 'An active title-specific reviewer assignment is required';
  end if;

  if new.source_kind = 'creator_document' then
    select d.owner_user_id, d.created_by
      into document_owner, document_creator
    from public.bridge_creator_documents d
    where d.id = new.document_id
      and d.status = 'VERIFIED'
      and d.revoked_at is null;

    if document_owner is null or not exists (
      select 1 from public.bridge_title_document_links l
      where l.title_id = new.title_id and l.document_id = new.document_id
    ) then
      raise exception 'Verified creator document must be linked to the reviewed title';
    end if;

    if new.reviewer_user_id in (document_owner, document_creator) then
      raise exception 'Evidence submitter or owner cannot independently review their own document';
    end if;
  elsif new.source_kind = 'production_asset' then
    select a.uploaded_by::text into document_uploader
    from public.bridge_production_assets a
    where a.id::text = new.document_id and a.title_id = new.title_id;

    if document_uploader is null then
      raise exception 'Production evidence asset must belong to the reviewed title';
    end if;
    if new.reviewer_user_id = document_uploader then
      raise exception 'Evidence uploader cannot independently review their own asset';
    end if;
  else
    raise exception 'Unsupported evidence source kind';
  end if;

  return new;
end;
$function$;

revoke all on function public.bridge_enforce_legal_evidence_review_independence() from public, anon, authenticated;
grant execute on function public.bridge_enforce_legal_evidence_review_independence() to service_role;

drop trigger if exists bridge_legal_evidence_review_independence on public.bridge_legal_evidence_reviews;
create trigger bridge_legal_evidence_review_independence
before insert on public.bridge_legal_evidence_reviews
for each row execute function public.bridge_enforce_legal_evidence_review_independence();

-- Keep review history append-only; the existing immutable trigger is retained.
