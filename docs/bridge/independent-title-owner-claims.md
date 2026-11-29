# Bridge independent title-owner claims

## Scope

Implement a claim workflow for an authenticated Creator or Studio claimant against an existing Bridge title. A claimant is not required to be the title's current recorded owner. The claim is a request for review only; it does not establish ownership, amend title ownership, create a rights grant, or authorize Loop publication.

Environment boundary: implementation and verification target Testing/Preview only. Production remains read-only and is not a migration target.

## Existing-path exclusion

Do not reuse `createRightsReadySubmission` in `src/lib/bridge/submissions.ts`. That path creates a new `bridge_titles` row and a DRAFT `bridge_rights_grants` row. It is not suitable for a claim against an existing title.

## Required data model

Create a distinct claim aggregate rather than overloading the existing one-submission-per-title intake table.

A claim record must include:
- immutable claim ID;
- existing `title_id`;
- claimant `user_id` and claimant account type captured at submission;
- claimed relationship/authority category;
- claimed rights scope as an untrusted claimant assertion (territories, languages, media/exploitation, term, exclusivity);
- status constrained to `PENDING`, `UNDER_REVIEW`, `NEEDS_INFORMATION`, `REJECTED`, or `APPROVED`;
- submitted/updated timestamps and reviewer identity/timestamps for internal decisions.

Evidence must be stored as private document references with uploader, document category, storage object key, checksum, upload timestamp, and verification status. Never expose storage object keys or legal document content to Creator, Studio, Buyer, or Investor APIs. Testing evidence uses a distinct private OCI bucket and a dedicated staging IAM identity/key; it must never fall back to the Primary bucket credentials.

Maintain append-only claim events for submission, evidence additions, reviewer assignment, request-for-information, decision, and administrative correction. Events must preserve actor, timestamp, event type, and minimal non-sensitive metadata. Do not place document contents or secrets in audit metadata.

## Authorization contract

- Claim creation: verified authenticated Creator/Studio only; server derives claimant identity from the verified session, never request payload.
- Claimant read: claimant may read their own claim's ordinary status and safe summary only.
- Evidence read/download, reviewer notes, legal checklist, internal decisions, and reviewer controls: Internal Legal / explicitly authorized reviewer scopes only.
- Admin read-only access, if permitted by existing policy, must not imply review or approval authority.
- Buyer and Investor: no claim/evidence access.
- No authorization decision may rely on user-editable `user_metadata`; use the existing verified actor / server-side RBAC contract.
- Direct database access from `anon` and `authenticated` must remain denied for private claim/evidence/event tables unless a narrowly scoped, tested policy is explicitly required. Prefer server-only access paths consistent with the repository's current architecture.

## Invariants

1. Claim submission must not update `bridge_titles.owner_user_id`, owner account type, or organization ownership.
2. Claim submission must not insert or update `bridge_rights_grants` or `bridge_legal_cases`.
3. Claim submission must not change title lifecycle/status or create a Loop publication/entitlement.
4. Approval is a legal-review decision only. Any later ownership amendment or rights grant requires a separate explicit, audited workflow and separate authorization gate.
5. Concurrent claims against one title must be supported; do not impose uniqueness on `title_id` alone.
6. Claimant cannot set reviewer identity, decision, status, timestamps, or verified evidence status.
7. All mutations must be transactional and append an immutable event.

## Required tests

- Creator submits a claim for an existing title owned by another account: accepted as PENDING.
- Studio submits a claim for an existing title: accepted as PENDING subject to organization membership/authority rules.
- Claimant cannot impersonate another user or organization.
- Creator A cannot read Creator B's claim or evidence.
- Studio A cannot read Studio B's claim or evidence.
- Creator and Studio cannot read legal evidence, reviewer notes, legal checklist, or decision controls, including through direct API calls.
- Buyer and Investor cannot read claims or evidence.
- Unauthorized Admin cannot approve/reject or access reviewer-only evidence.
- Authorized Internal Legal reviewer can read evidence and record an auditable decision.
- Claimant cannot modify claim status or reviewer decision.
- Multiple claims for the same title are supported.
- Submission leaves title owner, title status, rights grants, legal cases, Loop publications, and entitlements unchanged.
- Audit event append-only behavior is enforced.
- Every test runs against isolated TEST fixtures; no Production identities or records are copied.

## Malayalakkara fixture gate

Do not fabricate or copy Production personal records. Before a title-specific test, create an explicitly synthetic TEST title and synthetic TEST claimant identity, clearly marked as test data. Do not map K. M. Mathew or the Production title ID into Testing without a separate approved data-handling procedure.

## Implementation status — 29 November 2026

- API implementation: `src/routes/api/claims.ts`.
- Policy unit tests: `src/lib/bridge/claims-policy.test.ts`.
- Testing schema migration: `supabase/migrations/20261129171500_bridge_independent_title_claims.sql`, applied to Testing project `jbymleftneggcgutlcqu` only.
- Four private claim/evidence/review/event tables have RLS enabled, browser-role access denied, limited server-role grants, and append-only review/event triggers.
- CI and the Testing migration replay passed on the earlier code revision. The dedicated OCI identity hardening is now awaiting a fresh CI run.
- A branch-scoped Vercel Preview binding now targets the Testing Supabase project. Production variables were not changed.

## Migration provenance caveat

The connected execution tools did not provide a checked-out repository shell or Supabase CLI. The migration SQL is tracked and has been applied to Testing, but CLI-generated migration provenance is not verified. Keep the PR Draft and reconcile the migration with the Supabase CLI workflow before merge. Do not reapply the same migration to Testing or apply it to Production.

## Remaining blockers

- Production contains Mathew's verified Creator profile; Testing has neither the matching Auth user/profile nor the Malayalakkara Residency title row. No Production identity or title data has been copied and no synthetic claim has been created.
- A distinct private OCI Testing bucket and dedicated staging IAM identity/key are not provisioned. Required Preview variables are `OCI_STAGING_TENANCY_OCID`, `OCI_STAGING_USER_OCID`, `OCI_STAGING_PRIVATE_KEY`, `OCI_STAGING_FINGERPRINT`, `OCI_STAGING_REGION`, `OCI_STAGING_NAMESPACE`, and `OCI_STAGING_BUCKET_NAME`.
- Authenticated Creator, Studio, Legal Reviewer, Buyer, and Investor direct-API isolation tests remain pending.
- Authenticated Preview runtime verification remains pending.
