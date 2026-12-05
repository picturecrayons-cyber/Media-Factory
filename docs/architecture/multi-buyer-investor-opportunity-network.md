# Multi-Buyer & Multi-Investor Opportunity Network

## Status

Implementation design and safety contract. This document does not itself enable discovery, grant access, create offers, approve agreements, activate payments, or publish titles.

## Product scope

Bridge is the commercial control plane. Loop is one optional distribution destination, not the exclusive destination.

The network must support two independently governed opportunity types:

- **Story / Concept:** a curated development opportunity. The existing Story / Concept submission and curation workflow remains the source of the creator's submission and its curation state.
- **Finished Film:** a rights-cleared commercial opportunity. Existing title, rights, Legal, QC, asset, packaging, delivery, buyer-publication, and payment-entitlement controls remain authoritative.

Each opportunity can have multiple separately authorized buyers and multiple separately authorized investors. Buyer and investor participation is independent: an enquiry, invitation, offer, negotiation, or agreement for one participant must not grant access to another participant or to the other participant class.

## Existing capabilities to preserve and reconcile

- `bridge_story_concept_submissions` and `bridge_buyer_interest` already exist. The former has owner-only client read policy; the latter is server-only. Preserve the current Creator submission and admin curation lifecycle.
- `bridge_deals` already exists but models one `buyer_id` per row. Do not repurpose it as the multi-party opportunity model, broaden its existing RLS policy, or drop/rename it. Reconcile its real Production schema and consumers before any compatibility adapter or migration.
- `bridge_buyer_title_access` is the existing buyer-title access grant. Verify its actual columns, grant/revocation semantics, and current callers before reusing it.
- The commercial engine's quote/order/invoice/financial-ledger tables are service commerce and accounting primitives. They do not replace opportunity enquiries, participant-specific offers, negotiations, or signed rights agreements.
- Investor onboarding is currently reviewed/invite-controlled. Preserve Super Admin-only investor admission; opportunity participation must not silently create or elevate an investor account.

## Target domain model

Implement additive, server-authoritative records with explicit foreign keys and audit history. Final table names and columns must be reconciled against live Production catalog evidence before the migration is authored.

1. **Opportunity** — one commercial listing bound to one existing title/submission; kind is Story / Concept or Finished Film; publication state, owner, visibility, and eligibility are explicit. A Story / Concept opportunity requires its existing curation approval. A Finished Film opportunity requires the existing buyer-publication gates. A listing is not a rights grant or a publication approval.
2. **Participant access** — one grant per opportunity and participant, with participant class BUYER or INVESTOR, grant source/actor, status, expiry and revocation. No public or cross-participant default access. Investor access requires an already approved/invited investor profile.
3. **Enquiry** — independent buyer or investor enquiry tied to one opportunity and one authenticated participant. Keep each participant's private notes and materials private.
4. **Offer** — independently versioned offer/counteroffer tied to an enquiry/opportunity and its participant. Record commercial scope, amount/currency, territory, rights, language, term/window, exclusivity, conditions and expiry as structured, validated data. No offer automatically creates a license.
5. **Negotiation event** — append-only history of submitted, received, countered, accepted, withdrawn, expired, and rejected events with actor, timestamp, and version. A participant cannot edit another participant's event or impersonate the counterparty.
6. **Agreement** — versioned agreement record with exact parties, signatory authority, title/version, scope of rights, territory, language, destination, window, exclusivity, consideration, revenue share where relevant, evidence/document references, review state and execution evidence. Legal review and signature are separate from offer acceptance.
7. **Audit event** — append-only server audit for all grants, revocations, enquiries, offers, counteroffers, agreement review, execution and state transitions. Audit writes must be in the same database transaction as the corresponding state mutation.

Do not duplicate title ownership, rights-grant, QC, payment, entitlement, or settlement facts into an opportunity as a competing source of truth. Link to canonical records and re-check gates at every sensitive action.

## Authorization contract

- Resolve identity through the existing authenticated middleware and `requireVerifiedActor`; never trust client-supplied user IDs, account types, internal roles, opportunity owner, or participant class.
- Use the existing server-side RBAC permission model, adding narrowly scoped permissions only after reviewing `types.ts`, account-role grants, and tests.
- Creator/Studio: create and manage only their own authorized opportunity/submission; cannot grant themselves buyer/investor access, approve curation, clear rights/QC, approve agreements, or publish.
- Buyer: read only the opportunity's approved buyer-facing fields after an active buyer grant; create and read only their own enquiries/offers/events and agreements to which they are a party.
- Investor: read only explicitly approved investor-facing fields after an active investor grant; create and read only their own enquiries/offers/events and agreements to which they are a party. Investor materials must be separately classified; do not expose buyer-only materials or raw Legal/QC evidence.
- Internal Admin: may inspect authorized commercial operations and administer workflow only where explicit permission allows; must not perform Legal or QC reviewer actions by virtue of general admin access.
- Legal Reviewer: review agreement and rights evidence through the dedicated Legal permission; does not gain QC approval or finance settlement powers.
- QC Reviewer: perform QC actions only; no Legal approval or deal execution powers.
- Finance: read/record financial settlement through Finance permissions only; no Legal, QC, or opportunity participant administration.
- Super Admin: may invite/grant eligible participants and perform explicitly permitted control-plane actions, but cannot bypass rights, Legal, QC, delivery, payment, or entitlement gates.

All participant access and commercial records are server-only. Do not add broad Supabase client policies or rely on `auth.uid()` as the Bridge application identity boundary. Inspect actual grants, policies, RLS helpers, and server DB role before changing data access.

## Lifecycle and fail-closed gates

- An opportunity can be drafted without being discoverable.
- Story / Concept discovery requires the existing curation state to be APPROVED (or the explicitly approved introduced state) and an active opportunity publication decision.
- Finished Film buyer discovery requires the existing buyer-publication readiness checks to pass at query time and action time.
- Investor discovery requires an independent investor-facing publication decision and an approved investor participant grant; buyer publication does not imply investor publication.
- Enquiry does not grant access to protected files, full scripts, screeners, legal evidence, financial diligence, or production assets.
- Offer acceptance does not create an executed agreement, rights grant, payment, buyer entitlement, delivery authorization, or Loop publication.
- Executed agreement requires Legal approval and verified signatory/evidence. Any resulting license must use the canonical rights/licensing workflow.
- Payment and settlement must use the existing payment and finance ledgers. Playback requires its own active entitlement.
- Revocation/expiry immediately blocks future reads/downloads/actions and does not rewrite historical audit records.

## Required implementation sequence

1. Read-only schema and code reconciliation for the existing commercial tables, buyer grants, investor assignment model, opportunity visibility, and active route/API callers.
2. Additive schema migration with server-only access, explicit constraints/indexes, append-only event records, and local replay coverage. No Production migration in this workstream.
3. Server functions for opportunity publication, participant grants/revocation, enquiries, offers/counteroffers, and agreement lifecycle. Every handler re-resolves actor and opportunity and checks permissions and current gates.
4. Buyer and Investor workspaces with participant-specific views; Creator submission/workspace remains unchanged except for clearly authorized opportunity status visibility.
5. Admin/Legal/Finance work queues separated by permission; no general Admin action that substitutes for Legal/QC/Finance.
6. Exact-head CI, migration replay, unit/property tests, and authenticated multi-role E2E in isolated Testing/Preview. Do not substitute mocked identity or HTTP 200 for authenticated role tests.
7. Production remains HOLD until exact-head CI, authenticated isolation tests, reviewer-separation tests, agreement/legal gates, payment/entitlement tests, and production change approval all pass.

## Mandatory acceptance matrix

| Scenario | Expected |
|---|---|
| Two buyers are granted one opportunity | Each sees only their own enquiry, offer, negotiation and party agreements |
| Buyer A guesses Buyer B's record ID | Denied |
| Investor A guesses Investor B's record ID | Denied |
| Buyer attempts investor-only material | Denied |
| Investor attempts buyer-only material | Denied |
| Uninvited investor signs up or guesses opportunity URL | Denied; no account elevation |
| Creator changes owner, participant, curation, rights, QC or agreement state in payload | Denied |
| Creator/Studio reads another owner's opportunity | Denied unless explicitly authorized collaboration |
| Admin attempts Legal or QC decision | Denied without dedicated reviewer permission |
| Legal Reviewer attempts QC or Finance action | Denied |
| Finance attempts Legal/QC or participant-grant action | Denied |
| Offer is accepted without executed agreement | No license, payment, delivery, entitlement, or publication |
| Rights/QC/publication gate changes after listing | Protected action and buyer discovery re-check and fail closed |
| Participant access is revoked or expired | Subsequent access denied; audit history retained |
| Loop is not selected as destination | Other independently authorized destination workflow remains possible |

## Explicit exclusions

No Production database writes, migrations, grants, role changes, data backfills, payment activation, live agreements, title publication, Loop publication, or deployment are authorized by this implementation design. No existing Creator form, Story / Concept feature flag, title record, rights/legal/QC decision, or working submission path may be removed or bypassed.
