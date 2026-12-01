# Bridge Cloudflare Preview — Verification Report

Date: 2026-12-01

## Scope

Repository: `picturecrayons-cyber/Media-Factory`  
Branch: `cloudflare/bridge-preview`  
Verified commit: `cd378c33bd420a124266030805316b1d022ced93`  
Pull request: #983

## Existing repository CI — PASS

GitHub Actions run `46643023481` (CI, run 6153) completed with conclusion `success`.

| Job | Result |
|---|---|
| Main gate | PASS |
| `npm ci` | PASS |
| Existing Vercel-targeted build | PASS |
| TypeScript | PASS |
| Bridge ESLint | PASS |
| Existing test suite | PASS |
| Secret scan | PASS |
| Supabase migration replay | PASS |
| PostgreSQL workflow tests | PASS |

These results verify the existing repository CI at the commit above. They do **not** verify a Cloudflare build or Worker runtime.

## Vercel checks — BLOCKED

The commit status endpoint reports both `Vercel – media-factory` and `Vercel – bridge` as `failure`, with Vercel's account-deployment-blocked help URL as the target. No Vercel Production deployment was initiated by this branch.

## Cloudflare Worker verification — NOT RUN

No Cloudflare account/deployment connector is available in the current connected tool set. No authenticated Wrangler session, Worker deployment, Hyperdrive binding ID, or Cloudflare runtime test result is available.

## Source compatibility findings

- The app currently imports `nitro/vite` and selects `preset: "vercel"` for build/preview. This is the current Vercel build path and must remain unchanged until the Cloudflare path is independently verified.
- The repository has `package-lock.json`; CI uses `npm ci`. Cloudflare dependencies must be added through npm and the lockfile regenerated together. Do not hand-edit lockfile dependency metadata.
- The application uses `pg@^8.16.3`. Cloudflare Hyperdrive's official PostgreSQL guide documents `pg@8.16.3` as supported and requires Node.js compatibility. With a compatibility date on/after 2026-08-04, Cloudflare enables Node.js compatibility by default.
- The current database selector reads process environment variables and has Vercel Preview-specific staging guards. It does not yet read a Cloudflare Hyperdrive binding. Do not assume a Hyperdrive binding is wired merely because the driver version is supported.
- Transactional email currently imports Nodemailer and uses SMTP host/user/password settings. This path has not been verified in Workers. Preview mail must remain disabled/fail-closed until an approved HTTP delivery path is implemented and tested.
- The root route imports `@vercel/analytics/react`; a Cloudflare build must not bundle an incompatible Vercel-only analytics dependency without an explicit supported replacement or a Cloudflare-target-specific exclusion.
- OCI request signing and media flows have not been tested in `workerd`. Large media should continue to upload directly to OCI using signed URLs rather than being proxied through a Worker.

## Required before a Cloudflare Preview can be called verified

- [ ] Add `@cloudflare/vite-plugin` and Wrangler as dev dependencies using npm; commit the regenerated `package-lock.json`.
- [ ] Add a separate Cloudflare Vite build target while preserving the Vercel target.
- [ ] Implement a Cloudflare-specific Hyperdrive binding adapter with explicit Testing/Staging-only guard; prove it cannot select Production.
- [ ] Exclude/replace Vercel Analytics only for the Cloudflare target.
- [ ] Keep Preview transactional email disabled until an approved HTTP endpoint is available.
- [ ] Configure Preview-only Supabase, OCI and Razorpay Test credentials outside source control.
- [ ] Run Cloudflare Vite build, typecheck, tests, and local Worker-runtime smoke tests.
- [ ] Verify Supabase auth/session/callbacks, RBAC, title workflows, OCI signed upload/download/checksum, and Razorpay Test Mode.
- [ ] Authenticate to the Cloudflare Free account and deploy only to the `workers.dev` preview hostname.
- [ ] Confirm no custom domains, routes, DNS, Vercel Production, billing, or integrations changed.

## Safety status

No Production secrets were copied. No Cloudflare deployment was made. No Vercel Production, custom domain, DNS, billing, or integration settings were changed. No files were deleted or disabled.

## Official implementation references

- Cloudflare: [Migrate TanStack Start from Vercel to Workers](https://developers.cloudflare.com/workers/static-assets/migration-guides/vercel-to-workers/tanstack-start/)
- Cloudflare: [Connect to PostgreSQL with Hyperdrive](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/)
- TanStack: [Hosting guide](https://tanstack.com/start/latest/docs/framework/react/guide/hosting)
