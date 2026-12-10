# Crayons Bridge — Four-Segment Tenant Foundation

Status: implementation baseline; not production-certified.

## Platform boundary

StreamVista OPC Pvt Ltd operates Crayons Bridge as the SaaS platform owner. Its internal organization is not a customer Studio tenant. Customer workspaces are separate tenant types:

- Creator: individual workspace; organization membership may be added later for explicit creator collectives.
- Studio: production-company organization with owner, admin, producer and DIT memberships.
- Buyer: buyer-company organization with owner/admin/member access; title and screener access remains deal- and grant-specific.
- Investor: individual or investor-company workspace; participation and document access remains agreement-specific.
- Internal: StreamVista / Crayons Bridge operations, including QC, Legal, Rights, Finance, Platform Admin and Super Admin.

## Non-negotiable authorization rules

1. A tenant type is classification metadata, never an authorization grant by itself.
2. Authentication identity is the immutable authenticated user ID and verified identity-link mapping; email or display name is not ownership proof.
3. Every organization-scoped read/write checks active membership, organization status, role and resource ownership server-side.
4. Buyer access is limited to explicit, current title/deal grants, including territory, language, scope and expiry.
5. Investor access is limited to explicitly approved participation/agreement records. Participation does not itself prove legal ownership or guarantee returns.
6. Internal review roles are separate from customer roles. QC, Legal and Rights decisions remain distinct and auditable.
7. Crayons Bridge remains the publication authority. Loop must not infer publication eligibility from CMS records.
8. OCI object access is private and tenant-scoped; object paths are not authorization tokens.

## Migration in this phase

The migration 20261211120000_bridge_organization_tenant_types.sql adds the organization type column, classifies the existing Production StreamVista organization as internal only when its type is missing, preserves existing explicit types, and supports creator/studio/buyer/investor/internal values. The migration is additive and does not alter membership, title, rights, QC, Legal, deal, investment, payment, entitlement or publication records.

## Rollout order

1. Verify the migration against a disposable local Supabase replay.
2. Apply the additive migration to Testing only and inspect resulting classifications.
3. Implement and test a shared organization context for Studio, Buyer and Investor accounts without weakening Creator ownership.
4. Add Buyer organization deal-room membership and Investor organization participation membership only after schema/API contracts are reviewed.
5. Align RLS with the same server-side authorization model.
6. Run real authenticated cross-tenant tests for every customer segment and internal reviewer role.
7. Complete storage, OTP, Razorpay and protected playback gates.
8. Only after independent review and exact-head CI, prepare a controlled Production migration/deployment with backup and rollback plan.

## Explicitly out of scope

No automatic organization merging, no email-based ownership transfer, no migration of personal investor records into organizations, no rights or QC/Legal approvals, no payment/entitlement changes, no Loop publication changes, and no direct Production migration or deployment.
