-- Versioned electronic owner acceptance and explicit revenue waterfall.
-- This schema supports new title-specific draft licences; it does not backfill
-- or activate existing rights grants, licences, or publication records.

alter table public.bridge_title_licenses
  add column if not exists owner_acceptance_method text,
  add column if not exists owner_acceptance_terms_version text,
  add column if not exists owner_acceptance_terms_hash text;

alter table public.bridge_title_licenses
  drop constraint if exists bridge_title_licenses_owner_acceptance_method_check,
  add constraint bridge_title_licenses_owner_acceptance_method_check
    check (owner_acceptance_method is null or owner_acceptance_method = 'BRIDGE_ELECTRONIC_CLICK'),
  drop constraint if exists bridge_title_licenses_owner_acceptance_terms_hash_check,
  add constraint bridge_title_licenses_owner_acceptance_terms_hash_check
    check (owner_acceptance_terms_hash is null or owner_acceptance_terms_hash ~ '^[0-9a-f]{64}$'),
  drop constraint if exists bridge_title_licenses_owner_acceptance_consistency_check,
  add constraint bridge_title_licenses_owner_acceptance_consistency_check
    check (
      (owner_accepted_at is null and owner_accepted_by is null
        and owner_acceptance_method is null and owner_acceptance_terms_version is null
        and owner_acceptance_terms_hash is null)
      or
      (owner_accepted_at is not null and owner_accepted_by = owner_user_id
        and owner_acceptance_method = 'BRIDGE_ELECTRONIC_CLICK'
        and owner_acceptance_terms_version = agreement_version
        and owner_acceptance_terms_hash is not null)
    );

create index if not exists bridge_title_licenses_owner_acceptance_idx
  on public.bridge_title_licenses (title_id, status, owner_accepted_at);

-- The gross-receipts allocation is explicitly two-level:
-- owner = 50%; Bridge pool = 50%; Bridge gets 80% of pool and Loop 20%.
-- Effective allocation = 50% owner / 40% Bridge / 10% Loop.
-- Per-title overrides must be recorded in the immutable grant evidence snapshot
-- and matched against the executed agreement before acceptance and approval.
