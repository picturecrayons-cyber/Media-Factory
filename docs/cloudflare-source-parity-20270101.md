# Bridge source-parity port — 2027-01-01 (no merge / no deploy)

## Canonical paths (verified via GitHub connector)
- Repo `picturecrayons-cyber/Media-Factory`, main `3ab316a9623151aaf68b3d0f47188b3fe53ea83a` (2026-12-30).
- **Bridge app is at repo root** (`package.json`, `src/`, `supabase/`, `migrations/` at `/`).
  Local `cloudflare-bridge-test-20261227/bridge/` maps 1:1 to repo root — there is no `bridge/` subdir in canonical.
- Live Worker `crayons-bridge-test` deployment `81c926ea…`, version `a5fecb3a…`, 2027-01-01 17:53 IST (per parity report). Local `patched-worker.js` mtime 12:16 UTC matches that deploy window.
- No existing source-parity PR (open drafts #1685 catalogue categories, #1686 StreamVista Pay are separate).

## Production-only patches recovered (bundle backup sequence, in order)
1. Session REST fallback (`[bridge-session] pg failed, REST fallback`, profile + identity-link lookup).
2. Trailer/media REST fallback rebuild (bridge_assets trailer/screener via REST, embedded poster fallback).
3. RBAC rebuild (assigned-scope workstation tabs; **local source regresses canonical Legal Desk — see below**).
4. Homepage redesign wrapper + Admin Workspaces wrapper (`/admin/workspaces`, `/api/admin/workspaces`, `/admin/legal` → licensing rewrite).
5. Homepage v2: Success Stories (Kolumittayi/Koodu) vs Available for Licensing (rights-verified only), Work-with-Bridge one-click, dataLayer revenue clicks, logo.
6. Catalogue/media fix rebuild (Edge-first catalogue, featured-poster REST, dedupe).
7. Private Screening wrapper (`GET /private-screening`, `POST /api/private-screening-enquiry` → `bridge_business_enquiries`, pill injection) — source in `wrappers/private-screening-wrapper.js`.
8. Diagnostic + blue theme (`GET /api/diagnostics/session`, blue pill/logo colour).
9. MASTER/TRAILER REST fallback wrapper (`POST /api/loop/media` HMAC verify → publication/asset REST → OCI PAR redirect; no `archived_at`).
10. Session-continuity injection (signed-in users redirected from /signup, nav → My dashboard).
11. PAR-first delivery (`x-bridge-delivery: par-redirect`).
Plus zone-level content-type transform rules and inlined publishable-key/VITE bindings (deploy-time, not in repo; no secret values copied here).

## Ported in `port/` (canonical main + additive hunks only, commit-ready)
`src/lib/db.ts` (per-request pg Client on Workers), `src/lib/bridge/supabase-http.ts` (new PostgREST fallback),
`src/lib/bridge/session.ts` (REST fallback **merged onto canonical**, preserving `organization_id` + Legal Reviewer validation),
`src/routes/api/loop/catalog.ts` (Edge → REST → pg), `src/lib/bridge/loop-catalog.ts` (error logging),
`src/routes/api/public/featured-poster.ts` (REST fallback), `src/lib/auth/verify.server.ts` (`SUPABASE_URL`),
`src/routes/signup.tsx` (session continuity), `src/lib/error-component.tsx` (Retry/Home),
`src/lib/bridge/contact-context.ts` (private-screening context only, canonical partner/sponsor/territory kept),
`supabase/migrations/20270101120000_bridge_private_screening_enquiry_type.sql` (NOT applied),
`vite.config.ts` (opt-in `BRIDGE_NITRO_PRESET=cloudflare-module`, default stays Vercel),
`package.json` (`build:cloudflare-test` only; canonical test list kept), `wrangler.jsonc` (testing worker, no routes/domains/secrets),
`docs/cloudflare-source-parity-20270101.md` (this inventory, condensed).

## NOT ported — would regress canonical if pushed wholesale (local base is 27 Dec)
- `src/routes/admin/legal.tsx`: canonical 25.3 KB Legal Clearance Desk vs local 2.2 KB stub. Keep canonical; wrapper `/admin/legal` rewrite must be dropped once canonical route is in the build.
- `src/lib/bridge/rbac.ts` + test: local drops `canAccessLegalDesk`, Legal Reviewer eligibility/org checks, admin-cannot-appoint-legal, legal home route. Only additive bits worth a follow-up: `workstationTabsFor`, legal_reviewer `title.read_catalog`, any-internal-role workstation access — **founder/legal decision, not silently ported**.
- `src/routes/index.tsx` (canonical 22 KB vs local 10 KB), `src/components/bridge/public-catalogue.tsx`, `src/routes/admin.tsx`, `src/routes/account.tsx`, `src/routeTree.gen.ts`: homepage/admin/account redesigns exist live as wrappers; re-apply as reviewed UI diffs on canonical, do not overwrite.
- Wrapper-only, needs proper source routes before any redeploy: Private Screening page/API, Admin Workspaces index/API, homepage wrapper, MASTER/TRAILER PAR fallback (into `src/routes/api/loop/media.ts`), diagnostics endpoint, session-continuity injection, PAR-first header handling.
- Until those land: **do not redeploy Bridge from main** — it would lose items 4–11 above.

## Verification (local, merged tree = local base + port + canonical rbac/session-test)
- `node --check patched-worker.js` + private-screening wrapper: PASS.
- `npm run typecheck`: PASS.
- Targeted tests (contact-context, rbac, session-schema-regression, loop-catalog-auth, loop-media-auth, publish-gates): **54/54 PASS**.
- `npm run build:cloudflare-test`: PASS (nitro cloudflare-module; wrangler main/assets override warnings only).
- Caveat: full canonical-tree build not run (only candidate files fetched); CI on the PR is the canonical proof.

## Safety
No production redeploy, merge, DNS, secret, DB or Vercel change. No secret values in this bundle (env names only).
