# Three-title rights status consistency correction

## Scope

Correct the mismatch between Super Admin status labels, evidence checklist results, the title lifecycle, distribution readiness, and Loop publication authorization for the three production portfolio titles:

- Jananam 1947 Pranayam Thudarunnu — Malayalam
- Pranayam 1947 — Telugu (a separate title; never inherit rights from the Malayalam title)
- Malayalakkara Residency — Malayalam

This is a code-only corrective change. Do not modify any existing title, rights grant, license, legal case, QC case, document, evidence, ownership, publication, or asset record.

## Confirmed Production baseline (read-only, 2026-12-12)

- Jananam: lifecycle RIGHTS_REVIEW; latest grant DRAFT; latest Legal PENDING; QC PASSED; no Loop authorization.
- Pranayam 1947 (Telugu): lifecycle LICENSING_READY; latest grant VALID; grant language Malayalam; terms 79:21; evidence records unresolved conflicts; latest Legal APPROVED; QC PASSED; no Loop authorization.
- Malayalakkara Residency: lifecycle RIGHTS_REVIEW; no grant; latest Legal ACTION_REQUIRED; QC PASSED; no Loop authorization.

## Required behavior

1. A title's lifecycle status, a reviewer decision, a grant state, evidence verification, licensing readiness, and destination publication authorization are separate facts. Never infer one from another.
2. READY must be derived from a single shared, fail-closed assessment. Missing, conflicting, stale, unlinked, revoked, or unverifiable evidence means PENDING/BLOCKED.
3. Require agreement and ownership documents linked to the exact Bridge title, document status VERIFIED, not revoked, and an explicit legal evidence review decision ACCEPTED_AS_EVIDENCE. A text reference alone is not verification.
4. Require agreement scope, territory, language, exploitation model, exclusivity and effective dates to match the exact title and the current proposed grant/license. Compare actual parsed evidence; do not treat identifiers as proof.
5. Require commercial terms to be sourced from the accepted executed agreement evidence. For the specified default Loop TVOD package, require 80% rights holder / 20% Loop, TVOD and non-exclusive. Do not silently repair or normalize 79:21 or any conflicting dates.
6. For Pranayam 1947, enforce exact Telugu title identity and Telugu rights scope. A Malayalam grant must fail closed. Do not inherit rights from Jananam 1947 Pranayam Thudarunnu even where owner confirmation describes an association.
7. Where multiple grant/evidence records disagree on split, scope or dates, return explicit conflict blockers. Do not choose the newest record as an implicit conflict-resolution policy.
8. Legal reviewer APPROVED and QC PASSED may remain visible as recorded reviewer outcomes, but must not by themselves produce Rights READY or Licensing READY.
9. Loop publication authorization must call the same server-side eligibility assessment used by the readiness UI and must reject any unresolved blocker, including missing owner acceptance, agreement/ownership review, title-language mismatch, commercial mismatch, conflicting term dates, expired/not-yet-effective window, QC mismatch, or missing OCI provenance.
10. Dashboard counts, title Overview metrics, Super Admin evidence panel, preflight, and publication readiness must use consistent semantics. Do not show READY when the authoritative server assessment is pending or unavailable.
11. If the assessment service errors or evidence reads are unavailable, the result is UNKNOWN/BLOCKED, never READY.
12. Preserve current publication state. No automated demotion or mutation of title lifecycle/grant/reviewer data as part of this PR. Use read-time gating and server-side write prevention.

## Three-title expected outcomes against the current baseline

| Title | Expected rights/licensing result | Loop |
|---|---|---|
| Jananam 1947 Pranayam Thudarunnu | PENDING — grant remains DRAFT, Legal pending, ownership chain and scope still require independent review | BLOCKED |
| Pranayam 1947 (Telugu) | BLOCKED — Malayalam grant language conflicts with Telugu title; 79:21 conflicts with required 80:20; terms and validity records unresolved; documentary verification required | BLOCKED |
| Malayalakkara Residency | BLOCKED — no qualifying grant; Legal ACTION_REQUIRED; required agreement/LOA/ownership and commercial evidence unresolved | BLOCKED |

## Implementation checklist

- [ ] Add a typed shared rights-evidence assessment with explicit blocker codes and human-readable reasons.
- [ ] Build a read-only repository query that gathers exact title, all applicable grant versions, all linked evidence documents, latest evidence reviews, owner acceptance, Legal decisions, QC decision and asset provenance.
- [ ] Detect contradictory active or draft grant records rather than selecting one silently.
- [ ] Remove derived READY logic from client-only checks in the title workspace.
- [ ] Render recorded reviewer states separately from independently verified rights status.
- [ ] Apply the same assessment to dashboard metrics and Loop readiness API.
- [ ] Invoke the assessment inside the transactional Loop publication server action immediately before any write.
- [ ] Ensure no loop_titles, bridge_loop_publications, destination authorization or package write occurs when assessment is blocked.
- [ ] Keep buyer-facing catalogue and publication list fail-closed.
- [ ] Add tests for all three current title baselines and general mismatch/conflict cases.
- [ ] Add server-action tests proving publication rejects blocked states before any insert/update.
- [ ] Run exact-head CI: install, TypeScript, lint, unit tests, integration/Postgres tests, security/secret scans.
- [ ] Verify authenticated Super Admin, Legal Reviewer, QC Reviewer, Studio Owner, Studio Admin, Buyer and Creator isolation in Preview.
- [ ] Verify desktop and mobile Preview visually.
- [ ] Obtain independent security/legal review before merge consideration.

## Mandatory regression tests

- Telugu title + Malayalam grant => BLOCKED.
- Malayalam title + Malayalam grant => language match only; still PENDING without full document/evidence gates.
- 79:21 or any non-80:20 split for standard Loop TVOD => BLOCKED.
- Missing exploitation model or model other than TVOD => BLOCKED.
- Different grant/document effective dates => BLOCKED.
- Two evidence records with conflicting windows or commercial terms => BLOCKED.
- Reference string present but no linked, accepted, non-revoked document => BLOCKED.
- VERIFIED document without ACCEPTED_AS_EVIDENCE legal review => BLOCKED.
- Revoked document or grant => BLOCKED.
- Legal APPROVED against another grant ID => BLOCKED.
- QC PASSED for stale master/poster keys => BLOCKED.
- Assessment query failure => UNKNOWN/BLOCKED.
- All evidence valid but owner has not accepted the exact title license => BLOCKED.
- All rights gates pass but OCI provenance or downstream OTT gates fail => BLOCKED.
- All gates independently pass => readiness may be shown; actual Loop authorization remains a separate explicit authorized action.

## Non-goals / safeguards

- No rights approval, grant correction, legal decision, QC decision, owner acceptance or publication.
- No title identity or metadata changes.
- No synthetic production data.
- No database migrations or Production writes.
- No poster or media exposure.
- No Production deployment or merge as part of this PR.
- Do not expose signed URLs, OCI PAR tokens, storage credentials or private object keys.

## Acceptance

The Preview UI and server publication endpoint agree on one fail-closed assessment for all three titles. Current records remain unchanged. All three titles remain blocked under the confirmed baseline. PR remains Draft pending exact-head verification and independent review.
