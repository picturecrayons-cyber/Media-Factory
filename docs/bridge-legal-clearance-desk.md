# Crayons Bridge Legal Clearance Desk — implementation contract

## Scope

Build a dedicated internal Legal Operations desk for Bridge. This is a Bridge-only workflow. It must not create, modify, or reuse Loop authentication, sessions, profiles, or roles.

## Required workflow

1. **Evidence collection** — read title metadata, owner acceptance, verified and revoked creator documents, title-document links, existing rights grants, legal cases, QC state, territory/language scope, and effective windows from the canonical Bridge records. Do not create substitute documents or silently infer missing legal evidence.
2. **Legal preflight** — return a per-title checklist with explicit PASS / BLOCKED / CONFLICT / EXPIRED / UNVERIFIED / UNLINKED outcomes and source record references. Identify overlapping or duplicate rights grants and mismatched territory, language, or term. Preflight is read-only.
3. **Legal clearance** — expose a single action only when all mandatory checks pass. Require explicit confirmation and a reason. Write the legal decision and audit event atomically. Never auto-publish to Loop.
4. **Separate publication** — Loop publication authorization, delivery, HLS, playback, and payment remain separate gates.

## Authorization contract

- Verified Super Admin may operate in the Legal role under the Founder solo-operator rule. Record the acting role explicitly; do not fabricate an independent reviewer identity or require a second person.
- A dedicated Legal Reviewer may perform only the permissions explicitly granted to that role.
- Admin Workstations must not become broadly accessible to Legal Reviewer merely to fix navigation. Provide a narrow Legal Desk authorization boundary.
- Creator, Studio, Buyer, Investor, and unauthorised internal roles must not gain Legal clearance permissions.
- Existing title-owner acceptance, document integrity, revocation, ownership, conflict-of-interest, and rights-scope checks remain mandatory.

## Production safety

- Testing/CI only in this PR.
- No Production database migration, legal decision, rights-grant mutation, publication authorization, deployment, or merge.
- No paid OCR service, remote runtime OCR CDN, or paid compute.
- Missing source documents remain blockers and must be reported as such.

## Acceptance checks

- Legal Home links resolve to a usable Legal Desk.
- Super Admin can operate as Legal role without a second-person requirement, with auditable actor/role attribution.
- Legal Reviewer cannot access broad Admin Workstations or unrelated finance/asset/delivery datasets.
- Preflight discovers all linked canonical evidence and reports conflicts/missing/unverified/revoked records.
- Clearance is blocked on any mandatory blocker and is atomic with its audit event.
- Legal PASS does not authorize Loop publication.
- Automated role matrix and workflow tests pass; authenticated role E2E is reported separately if unavailable.
