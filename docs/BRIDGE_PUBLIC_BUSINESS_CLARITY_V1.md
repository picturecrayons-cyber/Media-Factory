# Crayons Bridge public business clarity — v1

## Positioning

**Crayons Bridge — Film Rights, Licensing & Delivery Platform**

Crayons Bridge helps film owners and studios prepare content, organise rights, manage licensing discussions and securely deliver approved media to buyers and destinations.

Crayons Bridge is not to be renamed. The descriptor explains the product category.

## Product boundaries

- Creator Workspace: individual creators and rights owners submit titles, manage title information and assets, provide evidence, and track review progress.
- Studio Workspace: production houses manage catalogues, teams, production submissions, assets and rights workflows.
- Buyer Workspace: approved buyers review eligible title listings and progress title-specific licensing and delivery workflows.
- Crayons Loop remains the consumer streaming destination. Bridge remains the single ingest, rights, QC, legal, licensing, commercial and delivery authority.

## Public service categories

1. Film & Media Ingest
2. Master & Artwork Preparation
3. Technical Quality Control
4. Subtitles & Dubbing
5. Platform Packaging & Delivery
6. Media Storage & Transfer

These are descriptive service categories, not a promise that every service is currently orderable. Public copy must state that scope, availability, turnaround and pricing are confirmed individually until live commercial configuration and fulfilment capacity are verified.

## Licensing clarity

Every licensing discussion should identify:
- content/title and version;
- buyer/licensee and rights owner/licensor;
- platform/media and exploitation mode;
- territory and language;
- start/end window;
- exclusive/non-exclusive status;
- permitted promotional and sublicensing rights;
- delivery scope and reporting obligations;
- commercial model: fixed fee, minimum guarantee or revenue share;
- signed agreement and required approvals.

A title listing, enquiry or screener is not a licence or a guarantee of platform acceptance, distribution, revenue or payment.

## Destinations

- Crayons Loop: owned consumer streaming destination.
- BookMyShow: external destination reference only. Do not imply a current partnership, acceptance or guaranteed placement without separately verified evidence.
- Additional destinations should be published only when their relationship and operational status are verified.

## Enquiry behaviour

The public Contact page submits a structured business enquiry to `bridge_business_enquiries`. It captures the submitter category, enquiry type, contact details and message. The server validates input, applies a same-origin request guard, a honeypot and an email-based rate limit. Direct anon/authenticated table access remains denied; only the trusted server runtime writes and Admin reviews the records.

Verified Admin / Super Admin users can review, assign to verified internal staff, update status (NEW, IN_REVIEW, QUALIFIED, CLOSED), and add private notes. Changes are audit logged. This enquiry workflow does not approve rights, legal evidence, licensing, title publication or service fulfilment.

## Service pricing and operational availability

The public service catalogue is descriptive. The Admin Service Readiness desk reads only active rate records from the existing `bridge_service_rates` table. It does not invent or seed missing prices. Fulfilment status is stored separately from the catalogue active flag and defaults to `UNVERIFIED`. Admin may mark a service AVAILABLE, LIMITED or PAUSED only with a verification note. No service is marked available by default.

## Release boundaries

- Use the canonical repository: picturecrayons-cyber/Media-Factory.
- No duplicate project, backend or database.
- No changes to film rights, legal approvals, licensing grants, publication eligibility, financial records or Crayons Loop authority.
- No Production deployment as part of this PR.
- Verify CI and Vercel Preview before considering merge or promotion.
