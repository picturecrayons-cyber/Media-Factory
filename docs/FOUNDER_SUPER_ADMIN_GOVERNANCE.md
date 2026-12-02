# Crayons Bridge Founder Super Admin Governance

Implementation tracking for Issue #986.

## Purpose

Promote the existing verified Studio owner identity to dual-capability Studio + Super Admin without changing account type, recreating the identity, transferring title ownership, or removing Studio organization ownership.

## Explicit founder identity

- Bridge account: `abijithasokan@crayonspictures.com`
- Existing account type: `studio`
- Existing organization: `STREAMVISTA OPC PVT LTD`
- The production implementation must bind the grant to the canonical Bridge user ID and exact verified identity.
- No other Studio, Creator, Buyer, or Investor profile may inherit this privilege by account type, display name, signup input, or organization membership.

The existing verified Super Admin identity `picturecrayons@gmail.com` must remain intact.

## Required architecture

1. Treat internal Super Admin authority as an explicit staff capability independent of the account's commercial account type.
2. Support the founder's Studio + Super Admin dual capability while preserving both:
   - Studio-owned titles and organization membership.
   - Internal Super Admin dashboard/control-plane access.
3. Resolve role and Studio organization scope server-side from canonical profile and active membership records.
4. No client-supplied role, account type, or organization identifier may grant authority.
5. Add a dedicated, audited Super Admin people-and-access control plane:
   - User/account inventory and safe search.
   - Internal role grant/revoke with least privilege.
   - Studio organization membership and invitations.
   - Account suspension/restoration where supported.
   - Access/session revocation controls where supported.
   - Audit history and security events.
   - Guardrails for last Super Admin and unsafe self-demotion.
6. Preserve separate QC, Legal, Rights, Finance, payment, entitlement, publication and revocation permissions. Super Admin must not bypass their evidence and workflow gates.
7. Append-only audit events for every role, membership, identity, or account-status mutation.
8. Use reversible or compensating actions; never delete user profiles, title records, assets, or audit history as a shortcut.

## Required verification

- Unit tests for dual-capability RBAC and founder identity binding.
- Server-action authorization tests for every mutation.
- Cross-role isolation tests for Studio, Creator, Buyer, Investor, Admin, Super Admin, QC Reviewer, Legal Reviewer and Finance.
- Organization and title ownership preservation tests.
- Last-admin, self-demotion, invitation replay, suspended-user, and unauthorised direct API tests.
- Exact-commit build, typecheck, lint, unit, secret scan, migration replay and PostgreSQL workflow tests.
- Authenticated Preview E2E for founder and all role boundaries.
- Read-back checks confirm the existing account, Studio organization and title ownership remain unchanged.

## Production release boundary

This document and branch are implementation-only. It does not authorize:
- Production DB writes or migration application.
- Production role promotion.
- User/session deletion or revocation.
- Customer email or invitation delivery.
- Payment/refund or billing changes.
- Title, asset, rights, entitlement or publication mutation.
- Crayons Loop application changes.
- Merge or Production deployment.

A separate exact-head review and explicit Production cutover approval are required after all tests pass.
