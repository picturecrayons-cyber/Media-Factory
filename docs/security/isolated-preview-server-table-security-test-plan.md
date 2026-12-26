# Isolated Preview Security Test Plan — Bridge Server-Only Tables

**Status:** Proposed test plan only — not an execution authorization  
**Target:** Isolated Preview deployment and isolated non-Production database only  
**Production:** READ-ONLY / HOLD  
**Architecture invariant:** Bridge authorizes → Loop delivers

## 1. Purpose

Verify that the 35 Production application tables reported by the RLS advisor as RLS-enabled with no policies remain inaccessible to browser/API client roles, and that every legitimate server-side access is protected by verified authentication, role/permission checks, tenant or ownership scoping, and auditable authorization.

This plan follows the read-only catalog audit and source review. It does not assert that all 35 tables are already fully safe. Source coverage is partial; complete route-to-table mapping and authenticated multi-role E2E remain NOT VERIFIED.

## 2. Scope

The audited set is 34 tables in `public` and one in `private`:

### Public schema (34)

- `bridge_asset_lineage`
- `bridge_buyer_interest`
- `bridge_clearance`
- `bridge_desk_notes`
- `bridge_desk_offers`
- `bridge_dit_copy_verifications`
- `bridge_dit_ingest_files`
- `bridge_dit_ingest_sessions`
- `bridge_dit_storage_objects`
- `bridge_enquiries`
- `bridge_language_rights`
- `bridge_license_packages`
- `bridge_notification_outbox`
- `bridge_notifications`
- `bridge_ops_flags`
- `bridge_organization_memberships`
- `bridge_organizations`
- `bridge_outlet_deals`
- `bridge_owner_submission_events`
- `bridge_package_entitlements`
- `bridge_publishing_partners`
- `bridge_screener_requests`
- `bridge_site_content`
- `bridge_studio_files`
- `bridge_title_archive_events`
- `bridge_title_license_destinations`
- `bridge_title_licenses`
- `bridge_title_owner_submissions`
- `bridge_title_seo`
- `bridge_title_submission_intake`
- `loop_enquiries`
- `orders`
- `titles`
- `user_entitlements`

### Private schema (1)

- `private.bridge_inbound_mail_events`

Supabase-managed `auth` and `storage` internals are excluded from this application-table test set. They must not be treated as application exposure findings without a separate schema/API exposure assessment.

## 3. Preconditions — all must PASS before tests

1. Use a dedicated Preview deployment and a dedicated isolated database. Do not point Preview at Production.
2. Verify the effective database project reference, host/pooler identity, and `BRIDGE_DATABASE_TARGET=staging` guard without revealing secret values.
3. Confirm the isolated database schema/migration baseline is explicitly identified. Do not apply Testing-only migrations to Production or assume Testing is schema-equivalent.
4. Create synthetic test identities and synthetic records only in the isolated environment. Do not reuse Production users, customer data, film evidence, credentials, signed URLs, or payment data.
5. Ensure logs and test reports redact bearer tokens, cookies, service-role keys, database URLs, signed URL query strings, personal data, and webhook secrets.
6. Confirm rollback means deleting only synthetic test fixtures in the isolated environment, using their recorded IDs. No Production cleanup is permitted.
7. Freeze the exact commit SHA, deployment ID, database project reference, schema migration version, and test runner version in the evidence report.

If any precondition is absent, mark the affected test BLOCKED; do not improvise against Production.

## 4. Identity and tenant test matrix

Create isolated synthetic identities:

- Anonymous browser client.
- Creator A and Creator B, independent accounts.
- Studio A owner/admin and Studio A member.
- Studio B owner/admin and Studio B member.
- Legal Reviewer (finding/review role only).
- Operations staff with only the permissions assigned for the test.
- Super Admin test identity only if the isolated environment has an explicitly provisioned test role.

Do not clone or impersonate the Production Super Admin. Never change the Production account `picturecrayons@gmail.com`.

For every tenant-owned or title-owned record, test the following:

| Actor | Own tenant/record | Other tenant/record | Expected |
|---|---|---|---|
| Anonymous | Read/write | Read/write | Deny |
| Creator A | Permitted Creator A actions only | Creator B and Studio B | Deny |
| Creator B | Permitted Creator B actions only | Creator A and Studio A | Deny |
| Studio A member | Explicit member permissions only | Studio B | Deny |
| Studio A owner/admin | Studio A scope only | Studio B | Deny |
| Studio B owner/admin | Studio B scope only | Studio A | Deny |
| Legal Reviewer | Assigned Legal review scope only | Unassigned or unrelated tenant scope | Deny |
| Operations | Explicit operation permissions only | Unrelated tenant scope | Deny |
| Super Admin test identity | Explicit administrative scope | As defined by test policy | Verify and audit |

A denied request must not reveal whether another tenant's record exists. Check response status, response body, timing-independent metadata where feasible, logs, and absence of side effects.

## 5. Required route-to-table inventory

Before running E2E, produce a complete mapping for all 35 tables:

- Table and schema.
- Every server function, route handler, action, webhook, trigger, RPC, scheduled job, and background worker that reads or writes it.
- Entry-point authentication mechanism.
- Verified actor resolution and account status checks.
- Permission/RBAC check.
- Tenant, organization, title, owner, or assignment predicate.
- Database client/role used (record the role class only; never reveal key material).
- Whether the call can execute with RLS bypass.
- Audit event and correlation ID.
- Negative tests and evidence location.

Search source for table identifiers, query-builder references, SQL strings, dynamic SQL, RPC names, and indirect helper calls. A search hit is not proof of a complete call graph; manually trace callers and helpers. Any table without a verified access-path inventory remains NOT VERIFIED.

## 6. Security test cases

### A. Direct client/API access

For every public-schema table in scope, test SELECT, INSERT, UPDATE, DELETE and relevant RPC access from anonymous and authenticated publishable-key clients. Expected: denied by grants/RLS and no data or side effects.

For `private.bridge_inbound_mail_events`, test that it is not reachable through exposed PostgREST/API schemas, browser clients, public RPCs, or untrusted route parameters. Verify API exposed-schema configuration from authoritative project configuration; do not infer it from schema name alone.

### B. Server-side privileged access

For every server-side service-role or privileged database path:

- No service-role key or privileged database credential reaches browser bundles, client responses, logs, source maps, or error messages.
- Authentication is validated server-side from a trusted session/token, not user-supplied identity fields.
- Authorization is performed before the privileged query or mutation.
- Queries include server-derived tenant/organization/title ownership or assignment constraints.
- Mutations validate state transitions and allowed fields.
- Denials create no writes, notifications, mail sends, storage operations, or downstream jobs.
- Audit records identify the authenticated actor, action, target, decision, and correlation ID without leaking secrets.

### C. Cross-tenant isolation

Attempt ID substitution, slug substitution, organization ID substitution, title ID substitution, pagination/cursor tampering, nested-resource substitution, and replay of another test identity's request. Test both reads and mutations.

### D. Storage and DIT

Test that DIT sessions, ingest files, storage objects, copy verifications and asset lineage are scoped to the authorized title, organization, session, and actor. Confirm that customer-supplied object keys or title IDs cannot redirect access to another tenant.

Signed URLs, if used, must be short-lived, narrowly scoped, server-issued after authorization, and absent from logs. No real OCI upload, copy, move, overwrite, delete, or recovery action is part of this test plan.

### E. Rights, licensing and Loop boundary

Verify that storage entitlement, billing state, order records, or package entitlement alone cannot grant ownership, rights approval, title publication, delivery authorization, or Loop playback.

Verify Bridge authorization gates remain distinct: rights/legal/QC/master/packaging/delivery/consumer entitlement. A negative gate must prevent downstream publication or playback. No Loop catalog mutation or publication is permitted during this test.

### F. Webhooks, mail and asynchronous work

Verify signature validation, replay protection, idempotency, sender/tenant association, bounded payload parsing, and authorization of any row mutation for inbound mail, notification outbox, notifications, enquiries, and orders. A valid webhook signature must not by itself grant cross-tenant authority.

### G. Public functions and triggers

Inspect all client-executable RPCs and trigger functions touching the 35 tables. For each, record EXECUTE grants, security-invoker/definer mode, fixed search_path, argument validation, caller authorization, and whether a caller can cause a privileged side effect.

The catalog audit identified three public client-executable functions referencing tables in the broader audited set:
- `bridge_enforce_destination_package_authorization` (trigger function; not a normal RPC).
- `bridge_sync_asset_oci_provenance` (trigger function; not a normal RPC).
- `bridge_title_buyer_visibility(text)` (Boolean-returning SQL function).

Confirm their exact grants and invocation semantics in the isolated environment. Do not infer that trigger EXECUTE grants allow direct invocation or that the Boolean function exposes underlying rows. Verify that the Boolean result cannot be used to enumerate or infer sensitive tenant data beyond its documented purpose.

## 7. Pass/fail criteria

**PASS** only when:
- All 35 tables have a complete route-to-table inventory.
- Every privileged access path has a documented and tested server-side authorization guard.
- Anonymous and authenticated clients cannot directly access protected tables or invoke unintended privileged behavior.
- Creator/Studio cross-tenant negative tests consistently deny access with no side effects.
- API schema exposure and the private schema boundary are evidenced from actual configuration.
- Audit events and logs are complete enough to reconstruct decisions without containing secrets.
- Storage/rights/Loop boundary tests demonstrate no entitlement escalation.
- Test evidence is tied to the exact commit, Preview deployment and isolated database.

**FAIL** for any confirmed unauthorized read/write, cross-tenant disclosure, missing authorization, leaked privileged credential, or unintended side effect.

**BLOCKED** where prerequisites, test identities, deployment, configuration evidence, or tooling prevent execution.

**NOT VERIFIED** where evidence is absent, incomplete, stale, or not tied to the exact tested head.

No aggregate PASS may be claimed while any required table or access path remains NOT VERIFIED.

## 8. Evidence package

Retain:
- Exact-head commit SHA and Preview deployment ID.
- Isolated database project reference (non-secret identifier only) and migration baseline.
- Route-to-table matrix for all 35 tables.
- Sanitized request/response evidence for positive and negative tests.
- SQL/catalog evidence for grants, policies, API exposure and function metadata.
- Audit-log correlation IDs and proof of no side effects on denied requests.
- Test report with PASS / FAIL / BLOCKED / NOT VERIFIED per case.
- Synthetic fixture IDs and cleanup confirmation.

Do not include secrets, tokens, personal data, Production records, or live signed URLs.

## 9. Stop conditions

Stop immediately and mark BLOCKED if:
- Any connection resolves to the Production Supabase project or Production database.
- The Preview database target cannot be independently proven to be isolated.
- A test would mutate Production or a customer-owned record.
- The requested test requires real OCI object operations, payments, email sends to real recipients, title publication, or Loop playback.
- A service-role credential would need to be displayed or copied into client-side code.
- Test identities cannot be isolated from real users.

## 10. Explicit non-authorizations

This document authorizes planning only. It does not authorize:
- Production database queries beyond previously approved read-only catalog checks, or any Production writes.
- Any Production or Testing migration application, schema/policy/grant/role change, or Auth setting change.
- PR merge, deployment, or Production configuration changes.
- Real customer test records, payment charges/refunds, outbound mail, OCI operations, title publication, or Loop playback.
- Changes to the sole Production Global Super Admin account.

Each implementation, test execution that creates records, migration, configuration change, merge, deployment, and publication requires its own explicit approval with exact scope, risk, rollback, verification, and expected outcome.

**Release posture remains: PRODUCTION READ-ONLY / HOLD / NO-GO until evidence.**
