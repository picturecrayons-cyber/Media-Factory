# Crayons Bridge Production Services Marketplace — CANDID CAMERAS

## Status
Implementation workstream opened on `feat/bridge-production-services-marketplace-candid`.
This document records the approved scope and security boundaries. It does not enable production access, bookings, payments, storage allocation, or publication.

## Product boundary
- Public brand and marketplace owner: Crayons Bridge.
- Public destination: a distinct **Production Services** marketplace.
- The existing **Content Marketplace** remains separate. Do not mix navigation, search, listing types, booking flows, permissions, or data access.
- Camera/equipment rental is a service booking, never a content licence, title entitlement, or Loop publication.
- CANDID CAMERAS is an authorised service provider. Its provider identity may be displayed on its own listings; the marketplace remains Crayons Bridge branded.

## Approved service scope
1. Camera, lenses, and production equipment inventory and rentals.
2. On-set DIT: camera/card offload, raw-footage ingest, manifests, checksum verification, Primary/Recovery copy verification, and handover.
3. Project-scoped raw-footage storage access and handover.
4. Service leads, rental booking requests, confirmations, cancellations, pickup/delivery, returns, and issue reporting.

No unrelated service categories are included in this scope.

## Actors and permissions
- CANDID Studio Owner: manage its organisation's inventory, prices, staff grants, and bookings.
- CANDID Studio Admin: only owner-granted inventory and booking management.
- CANDID Equipment Manager: manage inventory availability and assigned bookings.
- CANDID DIT Operator: DIT operations only for explicitly assigned productions/projects.
- CANDID Staff: read/operate only within explicit grants.
- Creator, Studio, Buyer: browse public service listings and create/read/manage only their own booking requests.
- Crayons Bridge Admin: platform-wide service oversight, support, and audit; no implicit raw-footage content access.

## Mandatory authorization rules
- Server-side authorization and database RLS are required; UI hiding is not authorization.
- Every listing, booking, equipment item, DIT assignment, and media object is scoped to its owning provider organisation and, where applicable, project.
- CANDID may only create/update its own organisation's equipment and fulfil its own bookings.
- Customers may only read their own bookings and authorised project media.
- No cross-studio inventory or booking access.
- Project Owner approval is required for raw-footage access/download/share.
- No partner may delete source footage, change media ownership, or administer Crayons Bridge storage infrastructure.
- Audit all inventory changes, booking state transitions, DIT ingest, media access, handovers, and returns.
- Prevent overlapping confirmed bookings for the same physical equipment/time window.
- A booking request is not confirmed until the provider accepts it; payment state must be separate from provider confirmation and fulfilment.
- Preserve existing assets, agreements, bookings, and audit history; no hard deletes.

## Architecture/reuse direction
- Reuse existing Bridge Studio authentication and organisation memberships.
- Reuse existing DIT ingest/manifest/checksum and OCI Primary/Recovery workflows, extending scope only after explicit project assignment and authorization review.
- Reuse existing service catalogue, quote/order/financial ledger where safe, but do not force equipment rental through title-bound quote/order assumptions. Introduce a service-resource booking domain with a nullable/non-title project reference only through a reviewed migration and compatibility tests.
- Keep storage infrastructure, allocation policy, official plan/pricing policy, and customer access governance under Crayons Bridge control.
- CANDID's equipment rental pricing may be configured for its own inventory within Bridge's platform policy. Partner-specific internal pricing/commission must remain server-side.
- Creator, Studio, and Buyer booking permissions must be added explicitly; existing Buyer permissions do not currently imply service booking access.

## Required implementation sequence
1. Inspect current Studio, Creator, Buyer, service revenue, DIT, membership, audit, and RLS code plus existing open PRs; reuse existing work and avoid duplicate workflows.
2. Define schema and server functions for provider-owned equipment, equipment photos, availability, booking requests, booking state transitions, and audit events.
3. Add explicit service permissions and server-side organisation/customer/project scoping; add RLS and negative cross-tenant tests.
4. Add separate Crayons Bridge-branded Production Services public pages and account booking views; do not alter Content Marketplace routes/search.
5. Integrate DIT assignment and project-scoped raw storage with existing verified DIT workflows.
6. Test availability race/double-booking, booking lifecycle, ownership isolation, Buyer/Creator/Studio permissions, media access, and payment separation.
7. Run exact-head CI, migration replay, RLS/security review, authenticated role E2E, and independent review before any production release.

## Release gate
Production remains HOLD / READ-ONLY / NO-GO until all required checks pass on the exact reviewed commit. No production DB, environment, deployment, storage allocation, customer data, or live booking changes are authorised by this implementation branch alone.
