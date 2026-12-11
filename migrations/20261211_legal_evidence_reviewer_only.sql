-- Restrict private evidence decisions to the appointed Legal Reviewer role.
-- This is an additive forward migration for environments where the original
-- evidence-review trigger has already been applied.
create or replace function public.bridge_enforce_legal_evidence_review_independence()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  reviewer_role text;
  reviewer_verified boolean;
  document_owner text;
  document_creator text;
  document_uploader text;
begin
  select internal_role, email_verified into reviewer_role, reviewer_verified
  from public.bridge_profiles
  where user_id = new.reviewer_user_id;

  if reviewer_role is distinct from 'legal_reviewer'
     or reviewer_verified is distinct from true
     or new.reviewer_role is distinct from 'LEGAL' then
    raise exception 'An appointed Legal Reviewer is required for evidence review'
      using errcode = '42501';
  end if;

  if new.source_kind = 'creator_document' then
    select owner_user_id, created_by
      into document_owner, document_creator
    from public.bridge_creator_documents
    where id = new.document_id
      and status = 'VERIFIED'
      and revoked_at is null;

    if document_owner is null or not exists (
      select 1 from public.bridge_title_document_links
      where title_id = new.title_id and document_id = new.document_id
    ) then
      raise exception 'Verified creator document must be linked to the reviewed title'
        using errcode = '23514';
    end if;

    if new.reviewer_user_id in (document_owner, document_creator) then
      raise exception 'Evidence submitter or owner cannot independently review their own document'
        using errcode = '42501';
    end if;
  elsif new.source_kind = 'production_asset' then
    select uploaded_by::text into document_uploader
    from public.bridge_production_assets
    where id::text = new.document_id
      and title_id = new.title_id
      and file_size > 0;

    if document_uploader is null then
      raise exception 'Production evidence asset must belong to the reviewed title and have a recorded uploader'
        using errcode = '23514';
    end if;

    if new.reviewer_user_id = document_uploader then
      raise exception 'Evidence uploader cannot independently review their own asset'
        using errcode = '42501';
    end if;
  else
    raise exception 'Unsupported legal evidence source kind'
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

revoke all on function public.bridge_enforce_legal_evidence_review_independence() from public, anon, authenticated;
grant execute on function public.bridge_enforce_legal_evidence_review_independence() to service_role;

drop trigger if exists bridge_legal_evidence_review_independence
  on public.bridge_legal_evidence_reviews;
create trigger bridge_legal_evidence_review_independence
before insert on public.bridge_legal_evidence_reviews
for each row execute function public.bridge_enforce_legal_evidence_review_independence();

create or replace function public.bridge_legal_evidence_reviews_append_only()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $function$
begin
  raise exception 'Legal evidence review records are append-only'
    using errcode = '23514';
end;
$function$;

drop trigger if exists bridge_legal_evidence_reviews_immutable
  on public.bridge_legal_evidence_reviews;
create trigger bridge_legal_evidence_reviews_immutable
before update or delete on public.bridge_legal_evidence_reviews
for each row execute function public.bridge_legal_evidence_reviews_append_only();

revoke all on function public.bridge_legal_evidence_reviews_append_only() from public, anon, authenticated;
grant execute on function public.bridge_legal_evidence_reviews_append_only() to service_role;
