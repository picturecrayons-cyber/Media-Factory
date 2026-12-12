-- Enforce a true two-person Bridge legal and publication approval sequence.
-- Independent Legal Reviewer accepts evidence; a different Super Admin approves
-- the title-specific licence. This is additive and does not approve existing rows.

create or replace function public.bridge_enforce_legal_evidence_review_independence()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  reviewer_role text;
  reviewer_email_verified boolean;
  document_owner text;
  document_creator text;
  document_uploader text;
begin
  select internal_role, email_verified into reviewer_role, reviewer_email_verified
  from public.bridge_profiles
  where user_id = new.reviewer_user_id;

  if reviewer_role is distinct from 'legal_reviewer' or reviewer_email_verified is distinct from true then
    raise exception 'Only an independent Legal Reviewer may accept or reject legal evidence';
  end if;

  if new.source_kind = 'creator_document' then
    select owner_user_id, created_by into document_owner, document_creator
    from public.bridge_creator_documents
    where id = new.document_id and status = 'VERIFIED' and revoked_at is null;
    if document_owner is null or not exists (
      select 1 from public.bridge_title_document_links
      where title_id = new.title_id and document_id = new.document_id
    ) then
      raise exception 'Verified creator document must be linked to the reviewed title';
    end if;
    if new.reviewer_user_id in (document_owner, document_creator) then
      raise exception 'Evidence submitter or owner cannot independently review their own document';
    end if;
  elsif new.source_kind = 'production_asset' then
    select uploaded_by::text into document_uploader
    from public.bridge_production_assets
    where id::text = new.document_id and title_id = new.title_id;
    if document_uploader is null then
      raise exception 'Production evidence asset must belong to the reviewed title';
    end if;
    if new.reviewer_user_id = document_uploader then
      raise exception 'Evidence uploader cannot independently review their own asset';
    end if;
  end if;
  return new;
end;
$function$;

create or replace function public.bridge_enforce_separate_super_admin_license_approval()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  approver_role text;
  approver_email_verified boolean;
begin
  if new.status not in ('APPROVED','AUTHORIZED') then
    return new;
  end if;

  select internal_role, email_verified into approver_role, approver_email_verified
  from public.bridge_profiles
  where user_id = new.approved_by::text;

  if approver_role is distinct from 'super_admin' or approver_email_verified is distinct from true then
    raise exception 'Final title licence approval requires a verified Super Admin';
  end if;

  if new.agreement_document_id is null or not exists (
    select 1
    from public.bridge_legal_evidence_reviews r
    join public.bridge_profiles reviewer on reviewer.user_id = r.reviewer_user_id
    where r.title_id = new.title_id
      and r.source_kind = 'creator_document'
      and r.document_id = new.agreement_document_id
      and r.decision = 'ACCEPTED_AS_EVIDENCE'
      and reviewer.internal_role = 'legal_reviewer'
      and r.reviewer_user_id <> new.approved_by::text
  ) then
    raise exception 'Executed agreement must be accepted by an independent Legal Reviewer before Super Admin approval';
  end if;

  if not exists (
    select 1
    from public.bridge_title_document_links dl
    join public.bridge_legal_evidence_reviews r
      on r.title_id = dl.title_id and r.document_id = dl.document_id
    join public.bridge_profiles reviewer on reviewer.user_id = r.reviewer_user_id
    where dl.title_id = new.title_id
      and upper(dl.evidence_type) in ('OWNERSHIP_CHAIN_OF_TITLE','CHAIN_OF_TITLE')
      and r.source_kind = 'creator_document'
      and r.decision = 'ACCEPTED_AS_EVIDENCE'
      and reviewer.internal_role = 'legal_reviewer'
      and r.reviewer_user_id <> new.approved_by::text
  ) then
    raise exception 'Ownership chain must be accepted by an independent Legal Reviewer before Super Admin approval';
  end if;

  return new;
end;
$function$;

drop trigger if exists bridge_title_license_separate_super_admin_approval on public.bridge_title_licenses;
create trigger bridge_title_license_separate_super_admin_approval
before insert or update of status, approved_by, agreement_document_id
on public.bridge_title_licenses
for each row execute function public.bridge_enforce_separate_super_admin_license_approval();

revoke all on function public.bridge_enforce_legal_evidence_review_independence() from public, anon, authenticated;
grant execute on function public.bridge_enforce_legal_evidence_review_independence() to service_role;
revoke all on function public.bridge_enforce_separate_super_admin_license_approval() from public, anon, authenticated;
grant execute on function public.bridge_enforce_separate_super_admin_license_approval() to service_role;
