-- Testing-only candidate: verified title-claim ownership association and Legal Reviewer gate.
-- Canonical bridge_titles.owner_user_id is deliberately never rewritten by this workflow.

create table if not exists public.bridge_verified_title_owners (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  owner_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  owner_account_type text not null check (owner_account_type in ('independent_creator','studio')),
  owner_organization_id uuid references public.bridge_organizations(id) on delete restrict,
  claim_id uuid not null unique references public.bridge_independent_title_claims(id) on delete restrict,
  verified_by text not null references public.bridge_profiles(user_id) on delete restrict,
  verified_at timestamptz not null default now(),
  revoked_at timestamptz,
  constraint bridge_verified_title_owners_no_self_review
    check (owner_user_id <> verified_by),
  constraint bridge_verified_title_owners_account_scope_check
    check ((owner_account_type = 'independent_creator' and owner_organization_id is null)
      or (owner_account_type = 'studio' and owner_organization_id is not null))
);
create unique index if not exists bridge_verified_title_owners_active_identity_uq
  on public.bridge_verified_title_owners(title_id, owner_user_id)
  where revoked_at is null;

alter table public.bridge_verified_title_owners enable row level security;
alter table public.bridge_verified_title_owners force row level security;
drop policy if exists deny_browser_access on public.bridge_verified_title_owners;
create policy deny_browser_access on public.bridge_verified_title_owners
  for all to anon, authenticated using (false) with check (false);
revoke all on public.bridge_verified_title_owners from public, anon, authenticated;
grant select, insert on public.bridge_verified_title_owners to service_role;

drop trigger if exists bridge_verified_title_owners_append_only on public.bridge_verified_title_owners;
create trigger bridge_verified_title_owners_append_only
  before update or delete on public.bridge_verified_title_owners
  for each row execute function public.bridge_independent_title_claim_append_only();

create or replace function private.review_independent_title_claim(
  p_claim_id uuid,
  p_reviewer_user_id text,
  p_decision text,
  p_decision_reason text,
  p_reviewer_notes text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $function$
declare
  v_claim public.bridge_independent_title_claims%rowtype;
  v_profile public.bridge_profiles%rowtype;
  v_evidence_count integer;
  v_bad_evidence_count integer;
begin
  if p_decision not in ('UNDER_REVIEW','NEEDS_INFORMATION','APPROVED','REJECTED') then
    raise exception 'Unsupported claim decision';
  end if;
  if length(trim(coalesce(p_decision_reason,''))) < 10 then
    raise exception 'A decision reason of at least 10 characters is required';
  end if;

  select * into v_profile
  from public.bridge_profiles
  where user_id = p_reviewer_user_id
    and internal_role = 'legal_reviewer'
    and email_verified = true
  for share;
  if not found then
    raise exception 'Verified Legal Reviewer role required';
  end if;

  select * into v_claim
  from public.bridge_independent_title_claims
  where id = p_claim_id
  for update;
  if not found then raise exception 'Claim not found'; end if;
  if v_claim.status not in ('PENDING','UNDER_REVIEW','NEEDS_INFORMATION') then
    raise exception 'Only reviewable claims may be decided';
  end if;
  if v_claim.claimant_user_id = p_reviewer_user_id then
    raise exception 'Claimant cannot review their own claim';
  end if;
  if v_claim.claimant_account_type not in ('independent_creator','studio') then
    raise exception 'Only Creator or Studio identities can become verified claim owners';
  end if;
  if not exists (
    select 1 from public.bridge_profiles claimant
    where claimant.user_id = v_claim.claimant_user_id
      and claimant.account_type = v_claim.claimant_account_type
      and claimant.email_verified = true
  ) then
    raise exception 'Claimant must have a verified matching Bridge profile';
  end if;
  if not exists (
    select 1 from public.bridge_titles t
    where t.id = v_claim.title_id and t.record_classification = 'TEST'
  ) then
    raise exception 'Ownership claims may only be decided for explicitly classified Testing titles';
  end if;
  if v_claim.claimant_account_type = 'studio' and not exists (
    select 1 from public.bridge_organization_memberships m
    where m.organization_id = v_claim.claimant_organization_id
      and m.user_id = v_claim.claimant_user_id
      and m.status = 'active'
  ) then
    raise exception 'Studio claimant must retain active organization membership at decision time';
  end if;

  if p_decision = 'APPROVED' then
    select count(*)::integer,
           count(*) filter (
             where verification_status <> 'VERIFIED'
                or verified_byte_size is distinct from expected_byte_size
                or sha256 !~ '^[0-9a-fA-F]{64}$'
                or verified_at is null
           )::integer
      into v_evidence_count, v_bad_evidence_count
    from public.bridge_independent_title_claim_evidence
    where claim_id = p_claim_id;
    if v_evidence_count = 0 or v_bad_evidence_count <> 0 then
      raise exception 'All claim evidence must be uploaded and independently verified before approval';
    end if;

    if exists (
      select 1 from public.bridge_verified_title_owners v
      where v.title_id = v_claim.title_id
        and v.revoked_at is null
        and v.owner_user_id <> v_claim.claimant_user_id
    ) then
      raise exception 'A different verified owner association already exists';
    end if;
    insert into public.bridge_verified_title_owners (
      title_id, owner_user_id, owner_account_type, owner_organization_id,
      claim_id, verified_by
    ) values (
      v_claim.title_id, v_claim.claimant_user_id, v_claim.claimant_account_type,
      v_claim.claimant_organization_id, v_claim.id, p_reviewer_user_id
    );
  end if;

  update public.bridge_independent_title_claims
  set status = p_decision,
      reviewer_user_id = p_reviewer_user_id,
      reviewer_notes = p_reviewer_notes,
      decision_reason = trim(p_decision_reason),
      reviewed_at = now(),
      updated_at = now()
  where id = p_claim_id;

  insert into public.bridge_independent_title_claim_reviews (
    claim_id, reviewer_user_id, decision, reviewer_notes, decision_reason
  ) values (
    p_claim_id, p_reviewer_user_id, p_decision, p_reviewer_notes, trim(p_decision_reason)
  );

  insert into public.bridge_independent_title_claim_events (
    claim_id, actor_user_id, event_type, event_metadata
  ) values (
    p_claim_id, p_reviewer_user_id, 'LEGAL_DECISION',
    jsonb_build_object('decision', p_decision, 'reason', trim(p_decision_reason), 'evidence_count', v_evidence_count)
  );

  return jsonb_build_object(
    'claim_id', p_claim_id,
    'title_id', v_claim.title_id,
    'decision', p_decision,
    'verified_owner_association_created', p_decision = 'APPROVED'
  );
end;
$function$;

grant usage on schema private to service_role;
revoke all on function private.review_independent_title_claim(uuid,text,text,text,text)
  from public, anon, authenticated;
grant execute on function private.review_independent_title_claim(uuid,text,text,text,text)
  to service_role;


-- Extend the authenticated title SELECT policy only for a verified claim association.
-- The underlying association table remains inaccessible to browser roles.
create or replace function private.bridge_has_verified_title_claim(p_title_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
set row_security = off
as $function$
  select exists (
    select 1
    from public.bridge_verified_title_owners v
    join public.bridge_loop_identity_links l
      on l.bridge_user_id = v.owner_user_id
     and l.auth_user_id = auth.uid()
    join public.bridge_profiles bp
      on bp.user_id = l.bridge_user_id
    where v.title_id = p_title_id
      and v.revoked_at is null
      and (
        (v.owner_account_type = 'independent_creator'
          and bp.account_type = 'independent_creator')
        or
        (v.owner_account_type = 'studio'
          and bp.account_type = 'studio'
          and bp.organization_id = v.owner_organization_id
          and exists (
            select 1 from public.bridge_organization_memberships m
            where m.organization_id = v.owner_organization_id
              and m.user_id = v.owner_user_id
              and m.status = 'active'
          ))
      )
  );
$function$;
revoke all on function private.bridge_has_verified_title_claim(text) from public, anon;
grant execute on function private.bridge_has_verified_title_claim(text) to authenticated;

drop policy if exists bridge_titles_verified_claim_owner_select on public.bridge_titles;
create policy bridge_titles_verified_claim_owner_select
  on public.bridge_titles
  for select to authenticated
  using (private.bridge_has_verified_title_claim(id));

-- The existing owner/buyer/internal RLS policies and the new verified-claim policy
-- are the complete read boundary for authenticated title-library queries.
grant select on public.bridge_titles to authenticated;
