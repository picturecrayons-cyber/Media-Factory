# Crayons Bridge Storage Marketplace — Preview implementation plan

**Status:** proposal only; Preview implementation scope  
**Base:** `main` at `e385cad3edac2a1254b1fd6609006984e15ea400`  
**Production:** READ-ONLY / HOLD / NO-GO  
**Feature activation:** prohibited until separate approval

## 1. Purpose and non-goals

Extend the existing Crayons Bridge application with a customer storage subscription control plane for Creators, Studios, Producers, DIT operators, Post-production Houses and licensed Buyers.

This proposal is additive and must reuse the existing Bridge identity, organization, asset, OCI, commercial, payment and audit foundations. It is not a replacement media backend or a Loop publication feature.

Explicit non-goals:
- No Production database writes, migrations, grants, role changes or configuration changes.
- No OCI bucket, compartment, IAM, key, secret or object changes.
- No uploads, copies, moves, overwrites, restores or deletions of customer or film media.
- No live plan prices, checkout, charges, subscription activation or billing.
- No merge to `main`, Production deployment, Loop publication or playback changes.
- No automatic organization mapping or backfill of existing title/assets.
- No access to or disclosure of secret values.

## 2. Verified repository and runtime context

The repository README identifies:
- TanStack Start + React 19.
- Supabase Auth and Postgres through `getSql()`.
- OCI Object Storage in Mumbai as the Bridge production media backend.
- Server-side OCI request signing, signed upload/download and verification that fail closed.
- Razorpay order/signature verification and idempotent webhook processing.
- Vercel project `bridge`, with Production from `main`.

Relevant existing code and schema inspected:
- `src/lib/bridge/oci-object-storage.server.ts`: server-side OCI signing, short-lived pre-authenticated upload/download requests, object verification and verified-object sealing.
- `src/lib/bridge/assets.ts`: title-scoped upload/download authorization, verified actor checks, audit events and entitlement checks.
- `src/lib/bridge/env.ts`: OCI, Recovery Vault and Razorpay integration configuration accessors; values remain server-side.
- `migrations/0021_bridge_organizations.sql`: organization and membership foundation; server-only tables, no browser Data API policies, and deliberately no name-based backfill.
- `migrations/0023_bridge_dit_storage_objects.sql`: DIT Primary/Recovery object evidence with checksum, ETag, size and verification state.
- `bridge_assets`, `bridge_organizations`, `bridge_organization_memberships`, `bridge_dit_storage_objects`, `bridge_service_catalog`, `bridge_service_rates`, `bridge_service_quotes`, `bridge_service_orders`, `bridge_service_invoices` and `bridge_payments` are present in the inspected Production inventory.

Database inventory comparison on 15 Dec 2026:
- Production: 109 public tables.
- Testing: 186 public tables.
- Testing includes `bridge_membership_plans`, `bridge_memberships`, `bridge_membership_events`, `bridge_membership_payments`, `bridge_vendor_services`, `bridge_vendor_budgets`, `bridge_vendor_expenses`, `bridge_vendor_expense_events` and `bridge_vendor_usage_snapshots`; these were not found in the Production public table inventory.
- This is a parity/reconciliation finding, not permission to promote Testing schema.

Production security advisor also reports leaked-password protection disabled and RLS-enabled/no-policy findings for some server-only tables, including organization and DIT storage evidence tables. No direct browser policy should be added as a quick fix. Validate grants, service-side authorization and intended server-only access in an isolated environment. Resolve the leaked-password control as a separate security gate.

## 3. Architecture and trust boundaries

### Control plane

Bridge remains the control plane for:
- authenticated user and verified organization membership;
- workspace creation, suspension and lifecycle;
- plan versions, capacity and service entitlements;
- upload/download authorization and quota reservations;
- verified object registry and append-only usage events;
- payment reconciliation, invoices and subscription state;
- retention, legal holds, recovery and audit.

OCI credentials and signing stay server-side. Browser clients receive only narrowly scoped, short-lived object access after Bridge authorization. Never trust a client-supplied workspace ID, organization ID, owner ID, bucket, object key, usage quantity or plan entitlement without resolving it against authenticated server-side records.

### Storage domains

Use one Crayons-controlled OCI master tenancy with explicit environment and security-domain separation. Validate actual OCI IAM and compartment constraints before provisioning anything.

Required domains:
1. Creator workspaces.
2. Studio workspaces.
3. Producer workspaces.
4. DIT ingest and transfer.
5. Post-production workspaces.
6. Buyer licensed-delivery workspaces.
7. Crayons Loop company-owned media vault.
8. Independent Recovery Vault.

Loop's vault must be isolated from customer subscription workspaces. Recovery must use separate access controls and independently verified copies. For stronger enterprise isolation, evaluate dedicated bucket/compartment allocation per customer against OCI limits and operating cost; do not assume prefixes alone are a sufficient security boundary.

Investors receive a separate restricted document-access model, not automatic customer vault access.

### Loop gate

Storage entitlement is never a title right, legal clearance, publication, delivery or playback entitlement. Preserve the invariant:

**Bridge authorizes → Loop delivers.**

Existing rights, Legal, QC, Master, Packaging, Delivery and consumer Entitlement gates remain authoritative and unchanged.

## 4. Proposed additive data model — not SQL or an approved migration

Design and review the following logical entities before writing migration SQL:

| Entity | Required responsibility |
|---|---|
| `bridge_storage_workspaces` | Personal or organization-owned storage workspace; owner, tenant type, state and storage domain |
| `bridge_storage_plans` | Versioned plan definitions, capacity, retention and included service limits |
| `bridge_storage_subscriptions` | Subscription lifecycle, effective plan version, period, grace and cancellation state |
| `bridge_storage_objects` | Workspace/object association, verified byte size, checksum, content type, storage tier and retention state |
| `bridge_storage_usage_events` | Append-only usage events with source, idempotency key, timestamp and measured units |
| `bridge_storage_usage_rollups` | Reproducible daily/monthly capacity, request, retrieval and egress aggregates |
| `bridge_storage_entitlements` | Effective capacity and allowed storage services, derived from verified subscription/payment state |
| `bridge_storage_audit_events` | Workspace, access, quota, lifecycle and billing actions |

Design constraints:
- Reuse `bridge_organizations` and `bridge_organization_memberships`; do not infer tenant identity from display names.
- Personal Creator workspaces must not require a Studio organization.
- Studio access is membership-based, with owner/admin/member capabilities explicitly defined.
- Do not silently remap existing `bridge_assets`, title owners or DIT objects.
- Preserve existing asset keys, title workflows and DIT evidence semantics.
- Prefer additive, server-only tables and explicit constraints. No broad grants or client-writable usage/billing rows.
- Store money as integer minor units with currency and tax treatment; do not use floating-point monetary amounts.
- Make plan versions immutable once referenced by a subscription or invoice.
- Make usage events append-only and idempotent; corrections use compensating events, not destructive edits.
- Capacity accounting must define whether it measures current live bytes, retained versions, recovery copies and soft-deleted objects. Show each component distinctly.
- Define whether quota reservation occurs before upload and reconcile it against verified object size after upload.

## 5. Authorization model

Every object operation must resolve, server-side:
1. Authenticated and verified actor.
2. Workspace record and current status.
3. Personal owner or active organization membership.
4. Role capability for the requested operation.
5. Object belongs to that workspace and allowed storage domain.
6. Active storage entitlement and remaining quota for writes.
7. Retention/legal hold and lifecycle constraints.
8. Audit event for allow and deny decisions where appropriate.

Required deny-by-default cases:
- Creator A cannot enumerate, read, overwrite or delete Creator B objects.
- Studio A cannot access Studio B objects, including guessed IDs and keys.
- Removed/suspended members lose access immediately.
- A Buyer cannot access masters outside an explicit, valid licensed delivery grant.
- An Investor cannot access customer vaults through investor document privileges.
- A customer cannot address Loop or Recovery storage domains.
- Expired, revoked or mismatched signed URLs cannot be reused for another key.
- Client-provided bucket names, object keys and tenant IDs cannot change the server-selected target.

Do not treat a hidden UI control or an unguessable object key as authorization.

## 6. Metering and billing design

### Metering

Record separately:
- verified logical bytes stored;
- storage duration and retained versions;
- upload/download requests;
- retrieval and egress bytes;
- DIT ingest/verification operations;
- recovery-copy capacity and restore operations;
- optional transcoding/proxy work as separately priced services.

Use object verification and trusted server-side/OCI evidence as sources of truth. Browser-reported byte counts are advisory only. Reconcile usage events with daily rollups and OCI billing/usage reports before charging.

### Subscription lifecycle

Proposed states: `PENDING_PAYMENT`, `ACTIVE`, `PAST_DUE`, `GRACE_PERIOD`, `SUSPENDED`, `CANCEL_AT_PERIOD_END`, `CANCELED`, `EXPIRED`.

- Create an order through the existing Razorpay server-side integration.
- Verify payment signature and captured/settled state on the server.
- Persist webhook receipt and payment transition idempotently.
- Activate entitlement only after verified payment evidence is durable.
- Reconcile provider events, internal payment rows, subscription state and invoices.
- Never trust a browser redirect as proof of payment.
- Cancellation must not immediately delete customer originals. Define grace, export and retention windows before customer-facing launch.
- Legal hold blocks deletion regardless of subscription state.

### Pricing

Prior suggested INR tiers are illustrative only and must not be enabled or advertised as live pricing until OCI invoice economics, storage duration, requests, replication, recovery, egress, taxes, payment fees and support costs are validated. No live checkout or charges are in this scope.

## 7. Preview implementation sequence

### Phase A — design and inventory
- Complete code-path mapping for identity, organizations, asset authorization, OCI operations, payment/webhook, audit and commercial orders.
- Reconcile repository migration history against both database migration histories.
- Confirm Testing-only schema origin and determine whether it is experimental, untracked, or intentionally environment-specific.
- Document OCI compartments, buckets, IAM principals and Recovery isolation from configuration metadata only; do not access secret values or change OCI.

### Phase B — isolated schema proposal
- Write migration design and rollback notes, but do not apply migrations to Production.
- Add a disposable database replay fixture and test schema only after exact migration history is reconciled.
- Do not backfill existing titles, assets, organizations or users.

### Phase C — Preview-only application code
- Add server-side domain types and authorization service behind a disabled feature flag.
- Add plan/workspace read-only surfaces first.
- Add quota reservation and metering behind test-only providers.
- Add fake payment provider for automated tests; no real Razorpay checkout or webhook activation.
- Add OCI adapter interface and deterministic fake adapter; no real OCI write operations.
- Add Super Admin review surfaces with read-only data and explicit audit visibility.
- No customer-facing production routes or live plan activation.

### Phase D — automated verification
- Unit tests for quota boundaries, plan versioning, payment idempotency and lifecycle transitions.
- Integration tests against disposable Postgres with RLS, grants and server-role assertions.
- Authenticated multi-tenant E2E with at least two independent Creators and two independent Studios.
- Negative tests for cross-tenant access, membership removal, guessed object IDs, expired URLs, quota overrun and payment replay.
- Loop preflight tests proving storage subscription cannot create publication or playback entitlement.
- Typecheck, lint, build, test, secret scan and exact-head CI.

### Phase E — review gate
- Review exact branch head and all CI results.
- Reconcile migrations before any database application proposal.
- Obtain separate authorization for any Testing migration, OCI provisioning, payment integration, merge, Production deployment, customer billing or publication.
- Production remains READ-ONLY / HOLD until all evidence is PASS.

## 8. Test acceptance matrix

| Test | Expected result |
|---|---|
| Creator A requests Creator B workspace/object | DENIED |
| Studio A requests Studio B workspace/object | DENIED |
| Removed Studio member requests prior object | DENIED |
| Buyer requests unlicensed master | DENIED |
| Investor requests customer storage | DENIED |
| Customer requests Loop/Recovery domain | DENIED |
| Expired or revoked URL | DENIED |
| Upload exceeds quota reservation | BLOCKED before signing |
| Actual verified bytes exceed reservation | Reconcile; do not silently over-allocate |
| Duplicate payment webhook | One durable payment transition |
| Failed/unverified payment | No active storage entitlement |
| Cancelled subscription | Grace/export policy; no immediate deletion |
| Legal hold | Deletion blocked |
| Recovery copy | Separate access boundary and SHA-256 verification |
| Storage subscription with uncleared title | Loop publication/playback remains DENIED |

## 9. Rollback and recovery

- Keep all Marketplace functionality behind a disabled feature flag.
- Stop new workspace creation, upload signing and subscription activation by disabling the feature; preserve existing title/DIT paths.
- Revoke newly issued short-lived URLs where supported and allow outstanding short-lived URLs to expire.
- Never roll back by deleting customer objects or usage/payment evidence.
- Use additive schema changes and tested forward-fix/rollback scripts in disposable environments.
- Preserve append-only payment and usage evidence; use compensating events for corrections.
- Keep Recovery Vault independent and verify recovery copies before any future DIT sign-off.
- No destructive cleanup or OCI lifecycle policy is part of this proposal.

## 10. Approval boundaries

This branch contains planning documentation only. It does not implement the Marketplace, add migration SQL, alter runtime behavior, provision OCI, activate billing, or change Production.

The current approval authorizes isolated Preview-only planning/code work. It does not authorize:
- applying migrations to any shared database;
- accessing, changing or exposing secrets;
- OCI IAM, bucket, key or object operations;
- real payment/checkout/subscription activation;
- merging to `main`;
- Vercel Production deployment;
- changes to the sole Global Super Admin account;
- Loop publication or playback changes.

Each of those requires its own exact-scope approval after risks, rollback and verification criteria are supplied.
