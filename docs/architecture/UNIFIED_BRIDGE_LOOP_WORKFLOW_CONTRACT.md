# Unified Crayons Bridge + Loop Workflow Contract

Status: isolated development specification; not a Production approval.

## Authority boundary
- Crayons Bridge is the sole source of truth for title ownership, submissions, evidence, QC, agreements, rights grants, legal decisions, marketplace permissions and Loop publication authorization.
- Crayons Loop consumes only a signed, read-only Bridge publication/catalogue projection. Loop must not create or repair Bridge rights, legal, QC, owner-acceptance or publication records.
- Bridge and Loop retain separate authentication, sessions, profiles and role systems. Matching email addresses do not link identities or sessions.

## Creator / Studio submission
One finished-film workflow: Save draft -> Resume -> Submit -> Receipt -> My Submissions.
- Creator access is limited to titles owned by that Creator.
- Studio access is limited to titles covered by active Studio membership and the permitted organization scope.
- Story / Concept remains a separate submission type and commercial path.
- Submission receipt confirms intake only; it does not certify ownership, QC, legal clearance, rights, marketplace eligibility or Loop publication.
- Preserve append-only submission events and audit history. Prevent duplicate active submissions without deleting prior receipts.
- Show one next action and a clear missing-evidence list; never label missing or unavailable evidence as passed.

## Title clearance and publication gates
A title may be routed only when the exact title, owner, agreement, rights grant and evidence are joined consistently:
1. Verified owner identity and authority to bind the rights holder.
2. Executed, title-specific agreement and chain-of-title evidence, linked to the title and grant.
3. Rights grant exactly covers destination, territory, language, exploitation model and active date window.
4. Grant-specific Legal evidence review is approved by a reviewer who is not the title owner and has no conflicting title/organization affiliation. Super Admin may operate internal roles under the Solo-Operator model; this does not permit self-review or conflict-of-interest review.
5. Current asset versions pass QC; master and artwork provenance, nonzero size and SHA-256 are verified.
6. OTT preparation, package, curation, delivery and playback preflight are independently certified.
7. Explicit Founder authorization records the exact publication dimensions and destination.

Do not infer missing dimensions from title language, old grants, display metadata or another agreement. Do not rewrite or promote a conflicting VALID grant automatically. Preserve old evidence and create a separately auditable correction / replacement proposal.

## Separate commercial channels
- Public Bridge catalogue listing, private Buyer listing, private Investor listing and Loop OTT publication are separate permissions.
- A title can be listed for a Buyer or Investor only when the corresponding channel eligibility and owner permissions pass; private records and owner contacts never appear in public output.
- Investor workflow: expression of interest -> scoped information access -> due diligence -> proposal -> term sheet -> executed investment agreement -> separately verified funding evidence. An enquiry or proposal is not an accepted investment, ownership transfer, rights grant or payment.
- No investment acceptance, money collection, entitlement or title-rights change is implied by a listing.

## Super Admin operating model
- Keep a single task-led Publishing Workspace with blockers, evidence links and next action.
- Preserve Super Admin platform control and the Founder-approved Solo-Operator model; do not impose a blanket multi-person reviewer requirement.
- Enforce title-specific reviewer independence and conflict checks. The owner, signatory or affiliated organization cannot approve its own legal evidence.
- Every decision is explicit, reasoned, timestamped and audited. No bulk auto-publication.

## Release and safety
- Implement only on isolated feature branches and synthetic/disposable test fixtures.
- No Production reads that expose secrets, and no Production writes.
- No migration application, merge, deployment, payment, publication, listing activation, pricing activation or email campaign without separate Founder approval.
- Fail closed when a schema, evidence source, signed catalogue, reviewer assignment or environment is unavailable.
