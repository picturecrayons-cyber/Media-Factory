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

## Implemented foundation

- `20261211120000_bridge_organization_tenant_types.sql` adds organization type classification and supports creator/studio/buyer/investor/internal values. Existing explicit types are preserved.
- `20261211123000_bridge_buyer_investor_organization_scopes.sql` adds optional Buyer organization ownership to deals and Investor organization ownership to individual agreements and title-investor records.
- Session loading resolves Studio, Buyer and Investor organization context only from an active membership joined to an active organization whose type matches the profile account type. Missing schema fails closed with no organization scope.
- Buyer Deal Room listing is filtered by the authenticated Buyer user or matching Buyer organization membership.
- Investor portfolio, agreement listing and title-detail access are filtered by the authenticated Investor user or matching Investor organization membership, record by record.
- Deal and investment tables remain server-only. Restrictive RLS deny policies block browser-role access even if another permissive policy is introduced. Server handlers must still enforce the matching authorization helpers.

Both Testing migrations have been applied and read-back verified after exact-head CI and disposable migration replay passed. No organization memberships, deals, agreements or investor records were created or reassigned. PR #1174 remains Draft and unmerged; Production has not been modified.

## Rollout order

1. Verify the migration against a disposable local Supabase replay.
2. Apply the additive migration to Testing only and inspect resulting classifications.
3. Complete exact-head CI/replay for the Buyer/Investor organization scope migration, then apply it to Testing only.
4. Verify the shared organization context and Buyer/Investor server-side resource scopes against real authenticated identities.
5. Review and complete membership administration and internal reviewer separation before any customer onboarding.
6. Run real authenticated cross-tenant tests for every customer segment and internal reviewer role.
7. Complete storage, OTP, Razorpay and protected playback gates.
8. Only after independent review and exact-head CI, prepare a controlled Production migration/deployment with backup and rollback plan.

## Explicitly out of scope

No automatic organization merging, no email-based ownership transfer, no migration of personal investor records into organizations, no rights or QC/Legal approvals, no payment/entitlement changes, no Loop publication changes, and no direct Production migration or deployment.
