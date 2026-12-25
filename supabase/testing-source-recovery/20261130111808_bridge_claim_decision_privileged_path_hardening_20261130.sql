-- Keep all ownership-claim records read-only to service_role.
-- The Vercel server uses the Testing DATABASE_URL as postgres and calls the
-- private Legal Reviewer transaction after independently hashing OCI objects.

create or replace function private.guard_independent_title_claim_decision()
returns trigger
language plpgsql
security definer
set search_path = ''
set row_security = off
as $function$
declare
  v_reviewer_is_legal boolean;
begin
  if tg_op = 'INSERT' then
    if new.status <> 'PENDING'
      or new.reviewer_user_id is not null
      or new.reviewer_notes is not null
      or new.decision_reason is not null
      or new.reviewed_at is not null then
      raise exception 'New ownership claims must begin pending without reviewer decisions';
    end if;
    return new;
  end if;

  if old.status = 'APPROVED' and new.status <> 'APPROVED' then
    raise exception 'Approved ownership claims are immutable; use a separate revocation workflow';
  end if;
  if old.status = 'REJECTED' and new.status <> 'REJECTED' then
    raise exception 'Rejected ownership claims are terminal';
  end if;

  if old.title_id is distinct from new.title_id
    or old.claimant_user_id is distinct from new.claimant_user_id
    or old.claimant_account_type is distinct from new.claimant_account_type
    or old.claimant_organization_id is distinct from new.claimant_organization_id
    or old.claimed_relationship is distinct from new.claimed_relationship
    or old.claimed_rights_scope is distinct from new.claimed_rights_scope then
    raise exception 'Claimant and title-bound claim details are immutable';
  end if;

  if new.status is distinct from old.status
    or new.reviewer_user_id is distinct from old.reviewer_user_id
    or new.reviewer_notes is distinct from old.reviewer_notes
    or new.decision_reason is distinct from old.decision_reason
    or new.reviewed_at is distinct from old.reviewed_at then
    select exists (
      select 1 from public.bridge_profiles p
      where p.user_id = new.reviewer_user_id
        and p.internal_role = 'legal_reviewer'
        and p.email_verified = true
    ) into v_reviewer_is_legal;
    if not v_reviewer_is_legal then
      raise exception 'Only a verified Legal Reviewer may change claim review state';
    end if;
  end if;

  if new.status = 'APPROVED' and not exists (
    select 1 from public.bridge_verified_title_owners v
    where v.claim_id = new.id
      and v.title_id = new.title_id
      and v.owner_user_id = new.claimant_user_id
      and v.owner_account_type = new.claimant_account_type
      and v.owner_organization_id is not distinct from new.claimant_organization_id
      and v.verified_by = new.reviewer_user_id
      and v.revoked_at is null
  ) then
    raise exception 'Claim cannot be approved without its matching verified owner association';
  end if;

  return new;
end;
$function$;

drop trigger if exists bridge_independent_title_claim_decision_guard
  on public.bridge_independent_title_claims;
create trigger bridge_independent_title_claim_decision_guard
  before insert or update on public.bridge_independent_title_claims
  for each row execute function private.guard_independent_title_claim_decision();

revoke all on table public.bridge_independent_title_claims,
  public.bridge_independent_title_claim_evidence,
  public.bridge_independent_title_claim_reviews,
  public.bridge_independent_title_claim_events,
  public.bridge_verified_title_owners
  from public, anon, authenticated, service_role;
grant select on table public.bridge_independent_title_claims,
  public.bridge_independent_title_claim_evidence,
  public.bridge_independent_title_claim_reviews,
  public.bridge_independent_title_claim_events,
  public.bridge_verified_title_owners
  to service_role;

revoke all on function private.review_independent_title_claim(uuid,text,text,text,text)
  from public, anon, authenticated, service_role;
grant execute on function private.review_independent_title_claim(uuid,text,text,text,text)
  to postgres;
