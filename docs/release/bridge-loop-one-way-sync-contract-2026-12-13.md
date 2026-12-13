# Bridge → Loop one-way integration contract

**Release boundary:** Preview/code verification only. This document does not authorize a merge, deployment, title authorization, publication, playback, or Production data change.

## Authority and direction

- Crayons Bridge is the only authority for canonical title identity, ownership evidence, rights grants, executed licences, independent Legal findings, QC, destination authorization, publication windows, suspension and revocation.
- A canonical Bridge title ID is retained as `bridge_title_id` in the Loop projection. Loop title IDs are destination identifiers only; they never replace the Bridge ID.
- Bridge's `authorizeLoopPublication` server action performs the gated publication transaction. It creates or updates the Loop catalogue projection and the Bridge publication / destination-package records only after the Bridge preflight and authorization checks pass.
- Loop's public catalogue and protected media paths read the authoritative `public_loop_catalog()` projection. A Loop CMS presentation flag is not publication authority.
- Loop operator tooling may change presentation-only fields such as `featured`. It must not create titles, change Bridge identity, publish/unpublish, change rights windows, alter destination authorization, or revoke a Bridge publication.

## Required flow

1. Creator or Studio submits into Bridge and receives a canonical DRAFT title.
2. Bridge verifies title ownership and supporting evidence, current master/artwork, QC, rights coverage, executed licence and independent Legal review.
3. A verified Bridge Super Admin separately authorizes the exact destination, territory, language, exploitation model and owner-accepted term.
4. Bridge writes the authorized Loop projection and destination package transactionally, with the canonical Bridge title ID and audit evidence.
5. Loop reads only the authoritative public catalogue projection. Playback independently checks the same authorization projection, current window, revocation and viewer entitlement.
6. Suspension, revocation or expiry must remove public visibility and deny playback. A Loop-side presentation change cannot restore authorization.

## Fail-closed invariants

- No evidence = NO-GO. A title lifecycle label or Loop CMS flag cannot substitute for documentary rights evidence or independent Legal approval.
- No Loop-originated write may create or modify Bridge rights, title ownership, QC, legal decisions, publication authorization or revocation.
- Unknown IDs, missing authorization data, RPC failures, expired windows and revoked publications fail closed.
- Preview integration tests use isolated Testing fixtures only. No Production credentials or title records are test fixtures.
- The current implementation and tests must be reviewed at the exact PR head; automated CI does not establish authenticated multi-role E2E or Production readiness.

**Bridge authorizes → Loop delivers.**
