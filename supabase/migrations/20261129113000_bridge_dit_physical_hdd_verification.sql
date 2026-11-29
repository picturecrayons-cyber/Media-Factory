-- Additive DIT evidence migration: allow a physical HDD manifest record while retaining legacy Recovery history.
alter table bridge_dit_copy_verifications
  drop constraint if exists bridge_dit_copy_verifications_copy_type_check;
alter table bridge_dit_copy_verifications
  add constraint bridge_dit_copy_verifications_copy_type_check
  check (copy_type in ('PRIMARY', 'HDD', 'RECOVERY'));

alter table bridge_dit_copy_verifications
  add column if not exists verification_method text not null default 'legacy_unclassified';

alter table bridge_dit_copy_verifications
  drop constraint if exists bridge_dit_copy_verifications_verification_method_check;
alter table bridge_dit_copy_verifications
  add constraint bridge_dit_copy_verifications_verification_method_check
  check (verification_method in ('legacy_unclassified', 'oci_primary_readback', 'trusted_scanner_signature'));

comment on column bridge_dit_copy_verifications.verification_method is
  'Evidence method: legacy_unclassified, oci_primary_readback, or trusted_scanner_signature. Browser-submitted manifests are not accepted as physical HDD proof.';