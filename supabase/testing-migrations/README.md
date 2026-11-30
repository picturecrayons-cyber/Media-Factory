# Testing-only ownership-claim migrations

These SQL files document migrations explicitly applied to Testing project `jbymleftneggcgutlcqu` only.

They are intentionally outside `supabase/migrations` and are not part of the Production migration chain. Do not copy them to Production or run them as part of a Production promotion.

## Applied Testing migrations

- `20261130111337_bridge_legal_case_internal_read_policy_20261130.sql`
- `20261130111340_bridge_verified_title_claim_review_20261130.sql`
- `20261130111511_bridge_verified_title_owners_privilege_hardening_20261130.sql`
- `20261130111808_bridge_claim_decision_privileged_path_hardening_20261130.sql`
- `20261130111808_bridge_claim_decision_privileged_path_hardening_20261130.sql`

## Unresolved migration-source provenance

The Testing database ledger contains the original Nov 29 base migrations:

- `20261129114049_bridge_independent_title_claims_testing_20261129`
- `20261129205417_bridge_legal_evidence_vault`

Their exact source files have not yet been recovered from the originating commit/branch. PR #958 and PR #962 contain related migrations with different version identifiers; those are not treated as substitutes and are not included in this Testing-only folder.

Until the exact base sources are recovered and reconciled, a clean-room replay of the ownership-claim feature from the Production migration baseline is NOT VERIFIED. The additive Testing migrations above were applied against the existing Testing schema only.

## Additional ledger note

The Testing ledger also contains `20261130111741_bridge_rights_evidence_vault_binding`. Its originating source was not found in the repository during this pass, and no corresponding binding table was found in the inspected schema. It is not included in this PR's migration files and remains NOT VERIFIED.
