# Targeted Bridge client-grant hardening — 14 December 2026

Status: **Draft implementation; Production not changed.**

## Scope

Migration: `20261214100000_bridge_targeted_client_grant_hardening.sql`

The migration narrows table-level capabilities only. It does not change table schemas, rows, RLS policy predicates, film rights, publication state, payment state, or Production configuration.

| Table | Removed client privilege | Preserved access |
|---|---|---|
| `bridge_buyer_prospects` | DELETE, TRUNCATE, REFERENCES, TRIGGER | Authenticated SELECT / INSERT / UPDATE, still subject to existing admin-only RLS policies |
| `bridge_production_assets` | TRUNCATE, REFERENCES, TRIGGER, MAINTAIN | Authenticated SELECT / INSERT / UPDATE / DELETE, still subject to existing owner-only RLS policies |
| `bridge_delivery_jobs` | Anonymous ALL; authenticated DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN | Authenticated SELECT / INSERT / UPDATE, still subject to existing internal-only RLS policy |
| `bridge_story_concept_submissions` | All anonymous table privileges | Authenticated SELECT / INSERT / UPDATE / DELETE, still subject to existing owner-only RLS policy |

The application paths for Delivery Desk and Story/Concept are server functions using the trusted database connection and existing Bridge authentication/RBAC checks. The inspected Delivery Desk server functions list, create, assign, complete and approve jobs; they do not expose a delete operation. The inspected Story/Concept server functions validate the actor and curation permission before owner submission or staff curation.

## Regression coverage

The disposable local Supabase migration replay now:
- Recreates verified empty pre-ledger baselines with their audited initial table privileges and existing policies, without copying Production rows.
- Replays the targeted migration as a candidate migration, not against Production.
- Asserts exact client-role grants and expected policy counts for all four tables.
- Verifies the required authenticated CRUD grants remain available where the application contract requires them.
- Verifies anonymous Story/Concept access is removed and existing authenticated owner access remains.

A separate Node regression test asserts that the candidate migration is part of local replay and that the grant/policy assertions remain present.

## Explicit limitations

- This is not an authenticated multi-user browser E2E test.
- No live Production migration or grant change has been applied.
- The migration must pass exact-head CI and disposable local PostgreSQL replay before it can be considered for a separate Production migration review.
- Production remains **HOLD / NOT CERTIFIED**. No PR merge or deployment is authorized by this patch.
