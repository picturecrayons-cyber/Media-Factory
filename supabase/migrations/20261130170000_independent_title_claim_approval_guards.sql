-- Testing-only independent title claim safeguards.
-- Claims are assertions, not ownership transfers. Canonical bridge_titles ownership is untouched.

create or replace function public.bridge_independent_title_claim_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  reviewer_role text;
  reviewer_verified boolean;
  has_verified_evidence boolean;
  has_matching_approval_review boolean;
begin
  if tg_op = 'DELETE' then
    raise exception 'Independent title claims cannot be deleted';
  end if;

  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id
      or new.title_id is distinct from old.title_id
      or new.claimant_user_id is distinct from old.claimant_user_id
      or new.claimant_account_type is distinct from old.claimant_account_type
      or new.claimant_organization_id is distinct from old.claimant_organization_id
      or new.claimed_relationship is distinct from old.claimed_relationship
      or new.claimed_rights_scope is distinct from old.claimed_rights_scope
      or new.submitted_at is distinct from old.submitted_at then
      raise exception 'Claim identity and asserted scope are immutable';
    end if;
  end if;

  if new.status = 'APPROVED' and (tg_op = 'INSERT' or old.status is distinct from 'APPROVED') then
    if new.reviewer_user_id is null or new.reviewer_user_id = new.claimant_user_id then
      raise exception 'Independent legal reviewer required';
    end if;

    select bp.internal_role, bp.email_verified
      into reviewer_role, reviewer_verified
      from public.bridge_profiles bp
      where bp.user_id = new.reviewer_user_id;

    if reviewer_role <> 'legal_reviewer' or reviewer_verified is distinct from true then
      raise exception 'Verified Legal Reviewer authorization required';
    end if;

    select exists (
      select 1
      from public.bridge_independent_title_claim_evidence e
      where e.claim_id = new.id
        and e.verification_status = 'VERIFIED'
        and e.sha256 ~ '^[0-9a-fA-F]{64}$'
        and e.verified_at is not null
        and e.verified_byte_size = e.expected_byte_size
    ) into has_verified_evidence;

    if not has_verified_evidence then
      raise exception 'At least one verified, checksum-bound claim evidence document is required';
    end if;

    select exists (
      select 1
      from public.bridge_independent_title_claim_reviews r
      where r.claim_id = new.id
        and r.reviewer_user_id = new.reviewer_user_id
        and r.decision = 'APPROVED'
        and length(trim(r.decision_reason)) >= 8
    ) into has_matching_approval_review;

    if not has_matching_approval_review then
      raise exception 'Append-only approval review record required before claim approval';
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists bridge_independent_title_claim_guard on public.bridge_independent_title_claims;
create trigger bridge_independent_title_claim_guard
before insert or update or delete on public.bridge_independent_title_claims
for each row execute function public.bridge_independent_title_claim_guard();

create or replace function public.bridge_independent_title_claim_evidence_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Claim evidence records cannot be deleted';
  end if;
  if old.verification_status = 'VERIFIED' then
    raise exception 'Verified claim evidence is immutable; supersede with a new evidence record';
  end if;
  if new.claim_id is distinct from old.claim_id
    or new.uploaded_by is distinct from old.uploaded_by
    or new.object_key is distinct from old.object_key
    or new.storage_bucket is distinct from old.storage_bucket
    or new.expected_byte_size is distinct from old.expected_byte_size
    or (old.sha256 is not null and new.sha256 is distinct from old.sha256) then
    raise exception 'Claim evidence identity and checksum are immutable';
  end if;
  return new;
end;
$$;

drop trigger if exists bridge_independent_title_claim_evidence_guard on public.bridge_independent_title_claim_evidence;
create trigger bridge_independent_title_claim_evidence_guard
before update or delete on public.bridge_independent_title_claim_evidence
for each row execute function public.bridge_independent_title_claim_evidence_guard();

-- The review/event history is append-only. Existing append-only triggers remain in place.
-- Claim tables are private server-workflow records; direct browser access is denied.
alter table public.bridge_independent_title_claims enable row level security;
alter table public.bridge_independent_title_claim_evidence enable row level security;
alter table public.bridge_independent_title_claim_reviews enable row level security;
alter table public.bridge_independent_title_claim_events enable row level security;

drop policy if exists deny_client_claims on public.bridge_independent_title_claims;
create policy deny_client_claims on public.bridge_independent_title_claims
  as restrictive for all to anon, authenticated using (false) with check (false);
drop policy if exists deny_client_claim_evidence on public.bridge_independent_title_claim_evidence;
create policy deny_client_claim_evidence on public.bridge_independent_title_claim_evidence
  as restrictive for all to anon, authenticated using (false) with check (false);
drop policy if exists deny_client_claim_reviews on public.bridge_independent_title_claim_reviews;
create policy deny_client_claim_reviews on public.bridge_independent_title_claim_reviews
  as restrictive for all to anon, authenticated using (false) with check (false);
drop policy if exists deny_client_claim_events on public.bridge_independent_title_claim_events;
create policy deny_client_claim_events on public.bridge_independent_title_claim_events
  as restrictive for all to anon, authenticated using (false) with check (false);

revoke all on public.bridge_independent_title_claims from anon, authenticated;
revoke all on public.bridge_independent_title_claim_evidence from anon, authenticated;
revoke all on public.bridge_independent_title_claim_reviews from anon, authenticated;
revoke all on public.bridge_independent_title_claim_events from anon, authenticated;

