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

drop trigger if exists bridge_legal_evidence_review_independence on public.bridge_legal_evidence_reviews;
create trigger bridge_legal_evidence_review_independence
before insert or update
on public.bridge_legal_evidence_reviews
for each row execute function public.bridge_enforce_legal_evidence_review_independence();

create or replace function public.bridge_enforce_legal_case_reviewer_independence()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  reviewer_role text;
  reviewer_email_verified boolean;
begin
  if new.status not in ('APPROVED','REJECTED') then
    return new;
  end if;

  select internal_role, email_verified into reviewer_role, reviewer_email_verified
  from public.bridge_profiles
  where user_id = new.reviewed_by;

  if reviewer_role is distinct from 'legal_reviewer' or reviewer_email_verified is distinct from true then
    raise exception 'Only a verified Legal Reviewer may record a legal case decision';
  end if;

  if not exists (
    select 1 from public.bridge_rights_grants g
    where g.title_id = new.title_id
      and g.id::text = new.evidence->0->>'grantId'
      and g.status = 'DRAFT'
      and g.created_by::text <> new.reviewed_by
  ) then
    raise exception 'Legal case decision must reference a title-matched DRAFT grant created by another user';
  end if;
  return new;
end;
$function$;

drop trigger if exists bridge_legal_case_reviewer_independence on public.bridge_legal_cases;
create trigger bridge_legal_case_reviewer_independence
before insert or update
on public.bridge_legal_cases
for each row execute function public.bridge_enforce_legal_case_reviewer_independence();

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
    if not exists (
    select 1
    from public.bridge_legal_cases lc
    join public.bridge_profiles reviewer on reviewer.user_id = lc.reviewed_by
    where lc.title_id = new.title_id
      and lc.status = 'APPROVED'
      and lc.evidence @> jsonb_build_array(jsonb_build_object('grantId', new.rights_grant_id::text))
      and reviewer.internal_role = 'legal_reviewer'
      and reviewer.email_verified is true
      and lc.reviewed_by <> new.approved_by::text
  ) then
    raise exception 'An independent verified Legal Reviewer must approve this exact rights grant before Super Admin licence approval';
  end if;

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
      and reviewer.email_verified is true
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
before insert or update
on public.bridge_title_licenses
for each row execute function public.bridge_enforce_separate_super_admin_license_approval();

revoke all on function public.bridge_enforce_legal_evidence_review_independence() from public, anon, authenticated;
grant execute on function public.bridge_enforce_legal_evidence_review_independence() to service_role;
revoke all on function public.bridge_enforce_legal_case_reviewer_independence() from public, anon, authenticated;
grant execute on function public.bridge_enforce_legal_case_reviewer_independence() to service_role;
revoke all on function public.bridge_enforce_separate_super_admin_license_approval() from public, anon, authenticated;
grant execute on function public.bridge_enforce_separate_super_admin_license_approval() to service_role;

-- The public Loop catalogue must independently enforce the two-person
-- approval chain for already-existing rows as well as newly approved licences.
-- Replacing the function is fail-closed: legacy approvals without a verified
-- Legal Reviewer and a distinct verified Super Admin disappear from the public
-- catalogue until the evidence and approval sequence is corrected.
create or replace function public.public_loop_catalog()
returns table(id text,bridge_title_id text,slug text,title text,synopsis text,description text,content_type text,language text,year integer,duration_minutes integer,maturity_rating text,director text,is_original boolean,original_badge text,status text,listed boolean,published boolean,featured boolean,access_tier text,tvod_rental_price numeric,poster_available boolean,backdrop_available boolean,trailer_available boolean)
language sql stable set search_path to '' as $function$
select l.id::text,l.bridge_title_id,l.slug,l.title,l.synopsis,
       coalesce(l.j->>'description',l.j->>'long_synopsis'),
       coalesce(l.j->>'content_type','Film'),l.language,
       coalesce(nullif(l.j->>'year','')::integer,nullif(l.j->>'release_year','')::integer),
       coalesce(nullif(l.j->>'duration_minutes','')::integer,nullif(l.j->>'runtime_minutes','')::integer),
       coalesce(l.j->>'maturity_rating',l.j->>'age_rating'),
       null::text,false,null::text,lower(l.status),l.listed,l.published,
       coalesce(nullif(l.j->>'featured','')::boolean,false),l.access_tier,
       nullif(l.j->>'tvod_rental_price','')::numeric,
       nullif(coalesce(l.j->>'poster_path',l.j->>'poster_url'),'') is not null,
       nullif(coalesce(l.j->>'backdrop_path',l.j->>'backdrop_url'),'') is not null,
       nullif(coalesce(l.j->>'trailer_path',l.j->>'trailer_url'),'') is not null
from (select base.*,to_jsonb(base) as j from public.loop_titles base) l
join public.bridge_loop_publications p on p.loop_title_id=l.id and p.bridge_title_id=l.bridge_title_id
join public.bridge_rights_grants g on g.id=p.rights_grant_id and g.title_id=p.bridge_title_id and g.status='VALID'
join public.bridge_title_licenses tl on tl.id=p.title_license_id and tl.title_id=p.bridge_title_id and tl.rights_grant_id=g.id and tl.status in ('APPROVED','AUTHORIZED')
 and tl.owner_accepted_at is not null and tl.approved_at is not null and tl.approved_by is not null and tl.agreement_document_id is not null
 and tl.approved_rights_model is not null and tl.approved_term_type is not null and tl.approved_third_party_distribution_policy is not null
join public.bridge_profiles approver on approver.user_id=tl.approved_by::text
 and approver.internal_role='super_admin' and approver.email_verified is true
join public.bridge_title_license_destinations ld on ld.license_id=tl.id and ld.title_id=tl.title_id and ld.destination='CRAYONS_LOOP' and ld.status='AUTHORIZED' and ld.authorized_at is not null and ld.revoked_at is null
join public.bridge_destination_packages dp on dp.title_id=p.bridge_title_id and dp.destination='CRAYONS_LOOP' and dp.rights_grant_id=g.id and dp.readiness_state in ('AUTHORIZED','DELIVERED') and dp.authorized_by is not null and dp.authorized_at is not null
join public.bridge_qc_cases q on q.id=dp.qc_case_id and q.title_id=p.bridge_title_id and q.status='PASSED'
join public.bridge_legal_cases lc on lc.id=dp.legal_case_id and lc.title_id=p.bridge_title_id and lc.status='APPROVED'
join public.bridge_profiles legal_reviewer on legal_reviewer.user_id=lc.reviewed_by and legal_reviewer.internal_role='legal_reviewer' and legal_reviewer.email_verified is true
join public.bridge_creator_documents ad on ad.id=tl.agreement_document_id and ad.status='VERIFIED' and ad.revoked_at is null
where lower(p.authorization_status)='authorized' and p.approved_at is not null and p.revoked_at is null and p.window_start is not null and p.window_start<=now()
 and ((tl.approved_term_type='PERPETUAL' and tl.expires_at is null and g.window_end is null and p.window_end is null)
  or (tl.approved_term_type='FIXED_TERM' and tl.expires_at is not null and g.window_end is not null and p.window_end is not null and p.window_end>now() and tl.expires_at>now() and g.window_end>now()))
 and p.territories @> array['WORLDWIDE']::text[] and p.languages @> array[l.language]::text[]
 and p.exploitation_models @> array[l.access_tier]::text[]
 and lower(l.status) in ('approved','published') and l.listed is true and l.published is true
 and exists (
   select 1 from public.bridge_legal_evidence_reviews er
   join public.bridge_profiles reviewer on reviewer.user_id=er.reviewer_user_id
   where er.title_id=p.bridge_title_id and er.source_kind='creator_document'
     and er.document_id=tl.agreement_document_id and er.decision='ACCEPTED_AS_EVIDENCE'
     and reviewer.internal_role='legal_reviewer' and reviewer.email_verified is true
     and er.reviewer_user_id<>tl.approved_by::text
 )
 and exists (
   select 1 from public.bridge_title_document_links dl
   join public.bridge_legal_evidence_reviews er on er.title_id=dl.title_id and er.document_id=dl.document_id
   join public.bridge_profiles reviewer on reviewer.user_id=er.reviewer_user_id
   where dl.title_id=p.bridge_title_id and upper(dl.evidence_type) in ('OWNERSHIP_CHAIN_OF_TITLE','CHAIN_OF_TITLE')
     and er.source_kind='creator_document' and er.decision='ACCEPTED_AS_EVIDENCE'
     and reviewer.internal_role='legal_reviewer' and reviewer.email_verified is true
     and er.reviewer_user_id<>tl.approved_by::text
 )
 and exists (select 1 from public.bridge_title_gate_certifications tg where tg.title_id=p.bridge_title_id and tg.ott_preparation_status='READY' and tg.packaging_status='COMPLETE' and tg.curation_status='APPROVED' and tg.delivery_status='READY')
order by l.created_at desc;
$function$;
