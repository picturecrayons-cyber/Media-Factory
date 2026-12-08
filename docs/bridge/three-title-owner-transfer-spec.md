# Three-title ownership transfer workflow — StreamVista recipient

## Status and safety boundary

This is a **draft implementation specification**, not an authorization to change title records.

- Scope is limited to the three title records listed below.
- Build and verify in the Testing environment only.
- Production remains **READ-ONLY / HOLD**. No Production database writes, migrations, grants, role changes, title-owner updates, rights changes, publication, payment, merge, or deployment are authorized by this PR.
- Do not infer copyright ownership from account role, Studio membership, production credit, or the fact that a title is associated with a Super Admin profile.
- No transfer is complete until all required evidence and independent approvals pass.

## Requested transfer map

| Transfer | Source account / recorded association | Destination | Title |
|---|---|---|---|
| A | `abijithasokan@crayonspictures.com` — Crayons Pictures Studio | `streamvistaltd@gmail.com` — intended Independent Creator | Jananam 1947 Pranayam Thudarunnu |
| A | `abijithasokan@crayonspictures.com` — Crayons Pictures Studio | `streamvistaltd@gmail.com` — intended Independent Creator | Pranayam 1947 |
| B | `picturecrayons@gmail.com` — Global Super Admin profile (account association only; not proof of copyright ownership) | `streamvistaltd@gmail.com` — intended Independent Creator | Malayalakkara Residency |

No other title, user, organization, or asset is in scope.

## Mandatory distinction

This workflow concerns transfer of the Bridge **title-record ownership/management association only**, if legally supported and approved. It does not transfer or imply:

- copyright or underlying intellectual-property ownership;
- any distribution, broadcast, OTT, TVOD, SVOD, AVOD, theatrical, or other exploitation right;
- an existing rights grant, license, mandate, agreement, or revenue entitlement;
- Super Admin, Legal Reviewer, QC Reviewer, Finance, Studio, or other platform privileges;
- ownership of the Crayons Pictures Studio organization.

A title-record transfer must never silently create, amend, approve, or activate a rights grant or Loop publication.

## Required fail-closed workflow

1. **Resolve the exact title record.** Use immutable title IDs and detect duplicate/alias records. Never select by display name alone.
2. **Verify source authority.** Confirm the source account's current title-record association and the authority to request a transfer. Account role alone is insufficient.
3. **Verify recipient identity and account type.** Confirm `streamvistaltd@gmail` is the intended existing Independent Creator account. Do not create a duplicate account or change its account type as a side effect.
4. **Collect title-specific legal evidence.** Require the applicable ownership/authority declaration, supporting agreements or chain-of-title documents, and evidence references. Evidence must be title-specific and reviewable.
5. **Independent Legal review.** A reviewer must be distinct from the source owner/submitter and must not have a title-scoped conflict of interest. Global Super Admin status is not a substitute for Legal approval.
6. **Explicit transfer approval.** Require a separately authorized approval action with a complete before/after snapshot and reason.
7. **Atomic, audited Testing transfer.** If and only if all gates pass, update only the permitted title-record ownership association. Record actor, source, destination, title ID, evidence references, approval, timestamp, and before/after values. Reject partial or duplicate execution; make retries idempotent.
8. **Post-transfer verification.** Verify source loses the transferred title-record permissions, recipient receives only the intended title-record permissions, unrelated titles remain unchanged, and no rights/publication/payment state changed.

## Title-specific holds

### Jananam 1947 Pranayam Thudarunnu

Known context indicates a Crayons Pictures / Abijith production association, while legal rights clearance remains pending. Require verified authority and independent Legal approval before changing the title-record owner. A QC pass does not satisfy the legal gate.

### Pranayam 1947

Known context indicates a Crayons / Abijith association, but title-specific rights/authority (including Telugu dub rights where relevant) remain unverified. Require documentary verification and independent Legal approval. Do not infer ownership or rights from the association alone.

### Malayalakkara Residency

**BLOCKED pending ownership reconciliation.** The requested source is a Global Super Admin profile, which is not evidence of copyright ownership. Existing context includes a competing/legacy claim associated with K. M. Mathew / New Darsan and pending evidence. Do not transfer this record until the chain of title, current rights holder, authorized signatory, and source authority are independently verified and any conflicting claim is resolved.

## Access-control requirements

- The source requester may submit a transfer request but may not approve their own request.
- The destination recipient may accept/acknowledge receipt but may not approve the source's authority or legal evidence.
- Super Admin may administer the workflow but may not bypass legal evidence, conflict-of-interest checks, or approval gates.
- Legal evidence remains hidden from Creator, Studio, Buyer, and Investor roles; access is limited to authorized Legal reviewers and narrowly authorized internal audit roles.
- Enforce title-scoped authorization on every read and write endpoint, not only in the UI.
- Deny by default for unknown roles, missing evidence, ambiguous title identity, stale approvals, and partial failures.

## Testing acceptance criteria

- [ ] Tests use isolated Testing data and the exact three title IDs after identity resolution.
- [ ] Two source-account transfer groups map to the single intended recipient.
- [ ] Each source can request only titles it is authorized to transfer.
- [ ] Requester cannot approve their own transfer.
- [ ] Recipient cannot approve source authority or legal evidence.
- [ ] Super Admin cannot bypass legal, QC, rights, or conflict-of-interest gates.
- [ ] Malayalakkara remains BLOCKED while ownership conflict/evidence is unresolved.
- [ ] A missing/invalid legal evidence reference blocks the transfer.
- [ ] A conflicted or self-reviewing Legal reviewer is rejected.
- [ ] Duplicate submission/retry is idempotent and cannot transfer twice.
- [ ] Atomicity is proven: failure leaves all title records unchanged.
- [ ] Audit log captures actor, title ID, source, destination, evidence, decision, reason, timestamp, and before/after state.
- [ ] Source and recipient API permissions are verified with authenticated role tests.
- [ ] Unrelated title records and Studio organization ownership remain unchanged.
- [ ] Rights grants, legal case status, QC status, Loop publication, playback entitlement, payment, and settlement remain unchanged.
- [ ] No Production connection or credentials are used by the test suite.

## Release gates

The PR must remain draft until source implementation, exact-head CI, database/RLS tests, and authenticated Testing E2E all pass. A green build alone is not certification.

Production remains **HOLD / NOT AUTHORIZED**. Any future Production transfer requires a separate explicit authorization after the evidence and Testing gates are independently reviewed.
