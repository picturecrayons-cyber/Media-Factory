# Crayons Bridge — Consolidated Product & Production Gap

Status: implementation PR; Preview-only validation required. Production remains HOLD / NOT CERTIFIED.

## Product decisions

1. One Crayons Bridge account registration and one authenticated identity.
2. During account creation, collect the applicable platform terms/legal agreement acceptance as a versioned, timestamped, attributable record. Account acceptance is not a title rights grant, distribution agreement, or owner consent.
3. Keep role and organization assignment server-authoritative. Public account choices are Creator, Studio/Company and Buyer/Acquisitions. Internal roles (Super Admin, Admin, Legal Reviewer, QC Reviewer, Finance) are invitation/provisioning-only.
4. Keep Story / Concept and Finished Film as separate submission paths.
5. Story / Concept submission ends at an intake receipt and status view. It must not push the user into a finished-film Title Workspace.
6. Finished Film submission is one continuous, resumable submission: metadata and credits → assets → rights scope and ownership → private legal evidence → technical delivery/QC → declaration and final submit. Save each section as draft; final submit creates one canonical title/submission and review tasks. No step may approve rights, QC, legal clearance or publication.
7. Storage products and subscriptions are a distinct sellable service using the existing Bridge service catalogue, quote/order/invoice/ledger and payment primitives.
8. Distributor discovery / theatre distributor matching is a separate service and lead workflow. It does not grant distribution rights or publish titles.
9. Marketplace is a separate commercial discovery and transaction surface.
10. Super Admin is the central control plane. It can oversee all modules but must not bypass independent legal/QC decisions, owner consent, rights scope or publication gates.

## Existing implementation to reuse

- Existing account onboarding and server-side profile/session resolution.
- Existing Creator, Studio, Buyer, Admin and Super Admin route guards and RBAC helpers.
- Existing Story / Concept form, curation desk and submission table.
- Existing canonical title, asset, creator-document, rights-grant, legal-case and QC-case models.
- Existing service catalogue, rates, quotes, orders, invoices, financial ledger and settlement structures.
- Existing buyer prospect, publishing partner, outlet deal and marketplace/deal structures.
- Existing audit ledger and server-only data-access pattern.

Do not create a second account system, title catalogue, document vault, payment ledger, Supabase project, Vercel project or object-storage system.

## Implemented in this PR

- Story / Concept success returns to the Creator submission desk and remains separate from Finished Film delivery.
- Finished Film creation saves a canonical DRAFT only. Draft intake records do not appear in Super Admin → Submissions and do not receive a receipt.
- Existing canonical film records can be submitted in place by their rightful Creator/Studio owner; the workflow does not create a second title record.
- Only the rightful Creator owner or active Studio organization owner/admin can save the authority declaration, upload private ownership evidence, and issue the final submission.
- Owners can initialize the approved, title-specific private evidence checklist. PDFs use the existing private OCI upload, SHA-256 verification and immutable sealed-document workflow.
- The owner uploads the actual film master and poster through the existing title-scoped asset uploader. Receipt issuance checks that both verified media objects were uploaded by the submitting owner.
- Final submission is idempotent and fails closed until the owner declaration, verified master, verified poster and every required Legal ownership/authorization document are present. It then writes a durable CBF receipt reference to the existing intake row.
- Receipt issuance does not change the title lifecycle status, approve a rights grant, approve QC/Legal/Rights, create a publication, or expose the film to Loop.
- Super Admin → Submissions displays only rows with SUBMITTED status and a real receipt reference. Older unverified intake rows remain drafts rather than being converted into synthetic receipts.
- QC approval requires all title-specific QC evidence rows to be independently VERIFIED. Rights approval requires all Legal and Rights evidence rows to be independently VERIFIED. Existing role-specific reviewer assignment and self-review prevention remain enforced.
- A title cannot enter QC through the lifecycle path without a committed owner receipt and verified master/artwork. Loop publication preflight remains fail-closed.

## Required implementation work in this PR series

### P0 — Registration, legal acceptance and identity
- Add versioned platform terms acceptance to account creation and persist acceptance server-side (document version, timestamp, user ID, accepted locale and source).
- Make acceptance mandatory before account activation; provide an accessible link to the exact agreement version.
- Keep title-specific rights declarations and executed agreements separate from platform terms.
- Verify account-type routing, invitation-only internal roles and organization membership boundaries.

### P0 — Unified Finished Film submission
- Replace the split concise-create / detailed-submit experience with one resumable sectioned flow.
- Reuse canonical title and private evidence APIs. Never store contract files in public URLs or public buckets.
- Add draft-save and final-submit idempotency; display a submission receipt and next steps.
- Do not create a duplicate title or evidence record when a user retries.

### P0 — Role and organization isolation
- Review all exposed-schema tables and document server-only vs client-accessible intent.
- Preserve deliberate deny-client policies; do not blanket-add RLS policies.
- Test Creator, Studio, Buyer, Super Admin, Admin, Legal Reviewer, QC Reviewer and Finance with two separate organizations.
- Verify cross-organization reads and writes are denied; verify legal and QC decisions remain separated.

### P1 — Separate commercial services
- Publish active storage products from the existing service catalogue with transparent units, prices, taxes and capacity terms.
- Connect quote → order → invoice → Razorpay payment → verified webhook → entitlement/fulfilment. Fail closed on missing payment evidence.
- Add distributor discovery as a separate enquiry/matching service using existing buyer/distributor prospect and partner records.
- Keep Marketplace discovery and transaction status distinct from rights approval and title publication.

### P1 — Super Admin
- Provide one role-gated overview of users, organizations, submissions, review queues, rights, assets, storage, products, orders, payments, distributors, marketplace and audit history.
- Use existing module APIs and authorization helpers. No client-only hiding as a security control.
- All high-impact actions require explicit confirmation, audit events and server-side authorization.

### P0 — Production and security blockers
- Repair the Preview database binding so Preview explicitly points to the approved isolated Testing/Staging Supabase project. Never allow Production fallback.
- Confirm the exact Preview variables and database project identity without printing secret values.
- Review leaked-password protection and decide/enable it through the approved Auth configuration process.
- Review RLS policies, table grants, Storage policies, RPC grants, webhook signature validation and private-document authorization.
- Verify OTP/SMTP, Razorpay Test Mode, OCI upload/download/checksum/recovery and protected playback in isolated Testing.
- Run exact-head CI, migration replay, authenticated role-isolation E2E and independent security review.

## Acceptance criteria

- Registration cannot complete without the current platform agreement acceptance record.
- Creator/Studio/Buyer users land only in their permitted workspace; internal roles cannot self-select at signup.
- Story / Concept submission returns to the Creator submission desk and never opens a finished-film workspace automatically.
- Finished Film starts as a private DRAFT; saving metadata never creates a receipt.
- The rightful Creator owner or active Studio owner/admin submits an existing title record without creating a duplicate.
- A durable receipt is issued only after the owner declaration, verified current master, verified poster and every required private ownership/authorization document are present.
- The Super Admin inbox lists only genuine submitted receipts; incomplete and historic/unverified records remain outside the receipt queue.
- Assets and legal evidence remain private and title/organization scoped.
- Receipt issuance leaves the title DRAFT and does not approve QC, Legal, Rights or publication.
- QC approval requires independent QC evidence verification; Rights approval requires independent Legal and Rights evidence verification.
- Storage checkout produces an entitlement only after verified payment capture/webhook.
- Distributor discovery and Marketplace do not imply rights authorization.
- Super Admin controls are server-authorized and audited.
- Cross-organization denial tests pass for every relevant role.
- Preview uses isolated Testing only; no Production fallback.
- Exact-head CI, migration replay, Preview smoke tests and independent review pass.

## Safety boundary

This PR must not merge or promote to Production as a side effect of implementation. No Production database writes, migrations, title changes, rights grants, legal approvals, QC decisions, publication changes, payments, storage operations or secret changes are authorized by this document. Production remains HOLD / NOT CERTIFIED until the release gates are independently satisfied.


## P0 — Application-wide real-time consistency and Title Workspace Gallery release gate

Crayons Bridge must operate as one connected operational platform, not as independently refreshed pages. This requirement applies to the Title Workspace Gallery and every role-facing operational surface.

### Required behavior
- A committed server-side mutation must propagate to every currently authorized connected session within **5 seconds** under normal Preview network conditions, without requiring a manual page refresh.
- Use canonical server state as the source of truth. Realtime events may invalidate/refetch authorized queries; they must never grant access, authorize a workflow transition, or be trusted as a replacement for server-side permission checks.
- Keep query keys and invalidation rules consistent for titles, asset versions, gallery selection/order, submissions, evidence, QC, rights/legal review, licensing, packaging, delivery, publication, buyer deals, finance and notifications.
- Title Workspace Gallery upload, replace, remove, reorder, poster/primary selection and asset-version changes must appear consistently across authorized Creator, Studio and internal sessions. A UI must not report success before the server confirms the mutation.
- Bridge → Loop publication and playback eligibility must refresh from the same authoritative title, rights, asset and entitlement state. No stale cache may make a blocked title visible or playable.
- On reconnect, tab focus or subscription recovery, the client must refetch authoritative state before presenting the affected data as current. Missed events must not leave a session permanently stale.
- Realtime payloads and subscriptions must respect title assignment, organization membership, reviewer scope and evidence confidentiality. Legal evidence documents and reviewer-only findings must not leak to Creator, Studio, Buyer or Investor sessions.

### Required authenticated acceptance tests
- Use genuinely separate authenticated sessions, not mocked identities or a shared browser session, for Creator, Studio, Super Admin, Internal Admin, Legal Reviewer, QC Reviewer, Buyer and Finance where applicable.
- Mutate a title, gallery asset, evidence item, review decision, licence, delivery state, buyer deal and publication state in one session. Verify every authorized second session reflects the committed state within the 5-second bound without manual refresh.
- Verify unrelated organizations and unauthorized roles receive neither the data nor an event that discloses its contents.
- Verify owner-facing gallery and submission views never expose private Legal evidence; Legal/QC reviewers can perform only their own assigned review actions; Internal Admin inspection does not confer review authority.
- Verify disconnect/reconnect and multi-tab recovery by comparing each session with a fresh authoritative server read.

### Release gate
Record this gate as PASS / FAIL / BLOCKED / NOT VERIFIED / NOT IMPLEMENTED. It is PASS only when exact-head CI, PostgreSQL tests, authenticated multi-role desktop/mobile E2E and Preview checks demonstrate the behaviors above. A successful build, HTTP 200, static dashboard rendering, mocked test or manual refresh is not proof of real-time consistency. Production promotion remains HOLD / NO-GO while any part is not PASS.
