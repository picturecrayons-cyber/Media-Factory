# Crayons Bridge — Frictionless Experience Audit

Date: 2026-12-23
Base: `main`
Branch: `feat/bridge-frictionless-experience-audit-20261223`

## Purpose

Inventory the current route/component surface and define a safe, incremental frictionless UX programme. This is an audit/planning artifact only: no runtime code, database schema, authentication configuration, secrets, environment variables, or Production settings are changed.

## Repository identity

Canonical implementation repository: `picturecrayons-cyber/Media-Factory`.
The separate `picturecrayons-cyber/CRAYONS-BRIDGE` repository was previously found empty; do not treat it as the implementation source unless ownership is explicitly changed.

## Route and module inventory

| Surface | Current route/files | Classification | Proposed experience |
|---|---|---|---|
| Public entry | `/`, `/pricing`, `/contact`, `/privacy`, `/terms` | Keep simple | Public browsing; defer sign-in until a protected action |
| Authentication | `/login`, `/signup`, `/forgot-password`, `/reset-password`, `/verify-email`, `/auth/callback`, `/auth/confirm` | P0 security-sensitive | One coherent auth entry, inline errors/verification, preserve return destination |
| Onboarding | `/onboarding` | P0 improve | Single progressive profile/workspace setup; save progress; don't duplicate existing profiles |
| Shared workspace | `/app`, `/dashboard`, `/workspace`, `/account` | P1 consolidate interactions | Context-aware workspace with inline profile and task completion |
| Creator | `/creator`, `/submit-film`, `/submit-concept`, `/title/$id` | P1 improve | Title-scoped draft, progressive metadata, autosave, missing-item checklist |
| Studio | `/studio`, `/media-storage`, `/deliveries`, `/services` | P1 improve | Organisation-aware workflow, persistent task context, upload progress and recovery |
| Buyer / licensing | `/buyer`, `/film-licensing`, `/for-buyers`, `/for-film-owners`, `/for-studios` | P1 improve | Enquiry and licensing steps in context; preserve filters and application state |
| Investor | `/investor` | P2 review | Profile-aware investor information; keep access boundaries |
| CMS / operations | `/cms`, `/admin-cms`, `/loop-cms`, `/internal`, `/admin` and `/admin/*` | Security-sensitive | Keep privileged workflows distinct; contextual confirmations, no weakening of RBAC |
| Admin submodules | `/admin/users`, `/admin/titles`, `/admin/licensing`, `/admin/publishing`, `/admin/channels`, `/admin/enquiries`, `/admin/invitations`, `/admin/mastering`, `/admin/services`, `/admin/workstations`, `/admin/database` | Security-sensitive | Improve task continuity without bypassing explicit approvals or audit records |
| API surfaces | `/api/auth/*`, `/api/loop/media`, `/api/buyer/poster`, `/api/public/*`, `/api/razorpay/webhook`, `/api/hostinger-incoming`, `/api/a2a/*` | Security-sensitive | No UX refactor may weaken server-side auth, validation, ownership, signatures or webhook verification |

## Existing reusable foundations found

- Auth client/provider, gates, route guard and current-user hooks under `src/lib/auth/`.
- Session restoration and tests under `src/lib/auth/session-restoration*`.
- Server-side token verification and middleware under `src/lib/auth/verify.server.ts` and `middleware.ts`.
- Signup classification and tests under `src/lib/auth/signup-classification*`.
- Bridge profile APIs and logic under `src/lib/bridge/profiles.ts`, `organization-profile.ts` and related tests.
- Title submission, licensing, rights, uploads, payment and QC helpers under `src/lib/bridge/`.

Reuse these foundations. Do not introduce a second auth provider or duplicate profile model.

## Frictionless interaction standards

1. Restore an existing Supabase session before deciding to show onboarding.
2. Keep public discovery public; ask for authentication only when the requested action needs it.
3. Collect only the profile fields required for the current workflow.
4. Verify email through the configured Supabase flow; never claim an unverified address is verified.
5. Keep optional phone capture separate from email authentication; do not introduce WhatsApp OTP without an approved provider and verified delivery path.
6. Autosave drafts with visible saved/error state and recoverable progress.
7. Keep users in the title/workspace context during metadata, evidence, upload and enquiry tasks.
8. Show missing requirements inline, but retain server-side gates for ownership, rights, QC, payment, publishing and admin actions.

## Mandatory security invariants

- Supabase remains the identity provider.
- Passwords are never stored in application profile tables or logs.
- Access tokens are verified server-side; browser metadata is not an authority for privileged roles.
- Refresh/session handling remains owned by the Supabase client.
- Profile completion is not equivalent to email verification, role assignment, payment, rights approval or QC approval.
- Creator, Studio, Buyer, Admin and Super Admin isolation remains enforced server-side and by RLS.
- No approval, publication, rights grant, production deployment or credential change is part of this UX programme.

## Delivery sequence

| Order | Work package | Acceptance evidence |
|---|---|---|
| P0 | Auth/session/profile route audit and regression baseline | Exact-head CI; session restoration, callback, email confirmation and role-isolation tests |
| P0 | Progressive profile/onboarding UX | Existing-user bypass; no duplicate profiles; verification state explicit |
| P1 | Creator/Studio title-scoped workflow | Draft persistence, upload recovery, ownership checks |
| P1 | Buyer/licensing enquiry continuity | Enquiry state persists; licensing gates unchanged |
| P1 | Reusable inline panels/checklists/autosave patterns | Accessibility, error, loading and keyboard tests |
| P2 | Admin and operational UX refinements | Role-specific access tests and audit trail preserved |

## Scope status

This is a route-level inventory and implementation plan derived from the current default-branch route tree and known auth/profile modules. It is not a line-by-line component audit or a certification of runtime behavior. Each work package requires code-level review and exact-head CI before any merge. Production remains HOLD / NOT CERTIFIED.
