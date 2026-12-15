# Production table-privilege correction proposal

**Status:** PROPOSAL ONLY — NOT IMPLEMENTED  
**Evidence source:** Read-only Supabase Production catalog and migration-ledger inspection, 2026-12-14  
**Production project:** `mlmgugivsyoxzdgwkbpu`

## 1. Purpose and boundaries

Prepare a narrowly scoped least-privilege correction for three existing tables. Preserve intended row-level access, application workflows, service-role access, and all existing RLS policies.

This proposal does not authorize or perform a Production write, grant/revoke, migration, configuration change, merge, deployment, title ownership change, or publication.

Out of scope:
- Global/default privilege changes, including `ALTER DEFAULT PRIVILEGES`.
- Any change to `supabase_admin` managed defaults.
- Any RLS policy rewrite or schema change.
- Any change to `postgres` or `service_role` privileges.
- Any change to private-schema exposure or SECURITY DEFINER helper execution.
- Any title, rights, payment, asset, or publication data change.

## 2. Read-only evidence

### `public.bridge_buyer_prospects`

Production migration `20261201145613_create_private_buyer_prospect_directory` explicitly grants only `SELECT, INSERT, UPDATE` to `authenticated`. Its RLS policies are admin-only SELECT, INSERT, and UPDATE; no DELETE policy exists. No matching application-code reference was found in the repository search.

The current Production `has_table_privilege` check reports that `authenticated` also has DELETE, TRUNCATE, REFERENCES, TRIGGER, and MAINTAIN. `anon` has no table privileges.

**Interpretation:** DELETE and non-row privileges exceed the recorded migration grant and RLS policy model. No direct client exploit path was demonstrated.

### `public.bridge_production_assets`

Migration `20261115164250_bridge_production_documents` explicitly grants SELECT, INSERT, UPDATE, DELETE to `authenticated` and all table privileges to `service_role`. Its four RLS policies are title-owner scoped, including DELETE. Application code reads this table in `src/lib/bridge/assets.ts`; database functions also read it for legal-evidence independence and title-archive dependency checks.

The current Production privilege check reports the intended CRUD privileges plus TRUNCATE, REFERENCES, TRIGGER, and MAINTAIN for `authenticated`. `anon` has no table privileges.

**Interpretation:** Preserve all four CRUD privileges. Remove only the additional non-row privileges.

### `public.bridge_story_concept_submissions`

Production has an explicit anonymous-deny RLS policy and an authenticated owner-only ALL policy. The recorded migration `20261113090257_bridge_story_concept_nonrow_privileges_20261113` revokes TRUNCATE, REFERENCES, and TRIGGER from `anon` and `authenticated`, but does not revoke PostgreSQL 17's MAINTAIN privilege.

The current Production privilege check reports SELECT, INSERT, UPDATE, DELETE, and MAINTAIN for both `anon` and `authenticated`; the anonymous RLS policy denies all rows.

**Interpretation:** Remove all direct table privileges from `anon` because the anonymous policy explicitly denies access. Preserve authenticated CRUD and remove only MAINTAIN.

### Risk characterization

These are excessive table ACLs / least-privilege findings, not confirmed exploitable vulnerabilities. RLS does not constrain table-level non-row privileges such as TRUNCATE. However, anon/authenticated roles cannot directly connect to PostgreSQL, and Supabase Data API does not expose SQL TRUNCATE as an ordinary table operation. No successful abuse path was demonstrated.

## 3. Proposed SQL — not executed

```sql
-- Buyer prospects: align authenticated ACL with the recorded
-- admin SELECT / INSERT / UPDATE policy model.
REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
ON TABLE public.bridge_buyer_prospects
FROM authenticated;

-- Production assets: preserve owner-scoped CRUD.
REVOKE TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
ON TABLE public.bridge_production_assets
FROM authenticated;

-- Story / Concept: the explicit anonymous-deny policy remains unchanged.
REVOKE ALL PRIVILEGES
ON TABLE public.bridge_story_concept_submissions
FROM anon;

-- Preserve authenticated owner-scoped CRUD; remove only MAINTAIN.
REVOKE MAINTAIN
ON TABLE public.bridge_story_concept_submissions
FROM authenticated;
```

## 4. Expected post-change privilege matrix

| Table | Role | SELECT | INSERT | UPDATE | DELETE | TRUNCATE / REFERENCES / TRIGGER / MAINTAIN |
|---|---|---:|---:|---:|---:|---|
| buyer prospects | anon | No | No | No | No | No |
| buyer prospects | authenticated | Yes | Yes | Yes | No | No |
| production assets | anon | No | No | No | No | No |
| production assets | authenticated | Yes | Yes | Yes | Yes | No |
| Story / Concept | anon | No | No | No | No | No |
| Story / Concept | authenticated | Yes | Yes | Yes | Yes | MAINTAIN: No; other listed privileges: No |

RLS remains the controlling row-level authorization layer. The matrix does not imply every authenticated user can act on every row.

## 5. Rollback SQL — not executed

The following restores the exact client-role privileges observed before the proposed correction:

```sql
GRANT DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
ON TABLE public.bridge_buyer_prospects
TO authenticated;

GRANT TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
ON TABLE public.bridge_production_assets
TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE, MAINTAIN
ON TABLE public.bridge_story_concept_submissions
TO anon;

GRANT MAINTAIN
ON TABLE public.bridge_story_concept_submissions
TO authenticated;
```

Rollback must be used only if a separately approved implementation is applied and verification detects an unexpected dependency. It must not be run merely as a precaution.

## 6. Required verification before any implementation approval

1. Capture exact pre-change ACLs, owner, grants, RLS flags, and policy definitions for all three tables.
2. Confirm the migration chain and source manifest are reconciled and the 108-migration disposable replay remains PASS.
3. Apply the proposed statements only in a disposable isolated database first.
4. Assert the expected `has_table_privilege` matrix above.
5. Assert all existing RLS policy names, commands, roles, USING expressions, and WITH CHECK expressions are unchanged.
6. Test anonymous Story / Concept SELECT, INSERT, UPDATE, DELETE are denied.
7. Test authenticated owner Story / Concept CRUD succeeds only within owner scope; non-owner operations are denied.
8. Test authenticated admin buyer-prospect SELECT / INSERT / UPDATE remain available and DELETE is denied.
9. Test title-owner production-asset CRUD remains available and non-owner operations remain denied.
10. Confirm service-role and postgres privileges are unchanged.
11. Run application regression tests and the security catalog checks again.
12. Record PASS / FAIL / BLOCKED / NOT VERIFIED for every test; any missing evidence is NO-GO.

## 7. Approval boundary

This document is a reviewable correction proposal only. A separate explicit authorization is required before creating or applying a security migration, modifying any database ACL, or changing Production. Merge and deployment require their own separate approvals.

**Production remains HOLD / READ-ONLY / NO-GO.**  
**Bridge authorizes → Loop delivers.**  
**NO EVIDENCE = NO-GO.**
