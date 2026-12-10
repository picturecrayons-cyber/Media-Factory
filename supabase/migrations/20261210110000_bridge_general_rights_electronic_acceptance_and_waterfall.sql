-- Versioned electronic owner acceptance and title-specific commercial terms.
-- No default revenue percentage is assigned; each allocation must match the
-- executed agreement for that title. Existing rights and publication records remain unchanged.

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

-- Revenue allocations remain intentionally unspecified at template level.
-- Each title's commercial terms must be recorded in its immutable grant evidence
-- snapshot and matched against the executed agreement before owner acceptance
-- and independent legal approval.
