# Crayons Bridge — Cloudflare Workers Preview

This branch is an isolated migration target. It must not be merged into `main` or used to change Vercel Production, existing domains, or DNS as part of the Preview exercise.

## Safety boundaries

- Worker name: `crayons-bridge-preview`
- Preview host: Cloudflare-managed `workers.dev` only
- `workers_dev` is enabled; no custom domain or route is configured.
- No Production secrets, database URLs, or OCI private keys are committed here.
- Do not configure a Production Supabase/Postgres connection in this Worker.
- Do not deploy until the Cloudflare account is confirmed to be on the Free plan and Preview-only credentials/bindings are configured.

## Framework migration

Cloudflare's supported TanStack Start path uses `@cloudflare/vite-plugin` with `@tanstack/react-start/plugin/vite`; the Vercel Nitro adapter must not be active in the Cloudflare build. Keep the existing Vercel build path unchanged for normal Vercel deployments.

Required package changes (generate and commit the npm lockfile with npm, do not hand-edit lockfile dependency records):

```bash
npm install --save-dev @cloudflare/vite-plugin@1.70.2 wrangler@4.169.1
```

Cloudflare-specific Vite configuration must:
1. Add `cloudflare({ viteEnvironment: { name: "ssr" } })` before TanStack Start.
2. Keep Tailwind, app environment and React plugins in the existing order after the Cloudflare adapter.
3. Exclude `nitro({ preset: "vercel" })` only for the Cloudflare build target; retain Nitro for the existing Vercel target.
4. Preserve the existing dev/build scripts and expose separate Cloudflare preview/deploy scripts so Vercel behaviour is not changed.

## Runtime blockers — must be resolved before deployment

### PostgreSQL

The application uses `pg` and transaction-level `PoolClient` operations. Configure a Cloudflare Hyperdrive binding for a dedicated Testing/Staging database only. The current database guard checks `VERCEL_ENV`; add a Cloudflare-specific explicit target guard so an absent or incorrect Preview database binding fails closed. Never point this Preview Worker at Production.

Do not replace the database layer with Supabase REST without a separate query/transaction compatibility review.

### OCI Object Storage

Keep OCI as the only media object store. Verify OCI request signing, `node:crypto`, `Buffer`, `AbortSignal.timeout`, streaming bodies, multipart upload and checksum flows in the Workers runtime. Upload media directly from the browser to OCI using the existing signed-upload flow; do not proxy large media through the Worker.

### Transactional email

The current mail adapter uses Nodemailer SMTP. Workers do not provide a general raw SMTP socket environment. Keep mail sending disabled/fail-closed in Preview until an approved HTTP mail endpoint is configured. Do not silently send live transactional messages from Preview.

### Authentication and payments

Use a separate Supabase Testing/Staging project and test credentials. Keep Razorpay in Test Mode only. Verify cookie/session handling, callback URLs, role isolation and webhook signature validation. Do not copy production secrets.

### Analytics

The root route imports `@vercel/analytics/react`. Remove or conditionally omit this component only in the Cloudflare build target; retain it for Vercel.

## Verification gates

Before any deployment:
- [ ] Cloudflare account authenticated and Free plan verified.
- [ ] Hyperdrive bound to the dedicated Testing/Staging database.
- [ ] Preview-only Supabase, OCI, and Razorpay Test credentials configured as secrets.
- [ ] HTTP mail delivery intentionally disabled or Preview endpoint configured.
- [ ] Cloudflare Vite build succeeds.
- [ ] TypeScript, lint and existing Bridge tests pass.
- [ ] Login, RBAC, title submission, QC, rights, OCI upload/download/checksum and payment Test Mode pass.
- [ ] Confirm deployment URL is a `workers.dev` hostname.
- [ ] Confirm no custom domains, routes, DNS records, or Vercel settings changed.

## Current status

This file and `wrangler.jsonc` establish the isolated Worker configuration only. Application adapter changes, dependency lockfile regeneration, runtime compatibility fixes, tests and deployment are still gated on the above prerequisites. Do not describe the Preview as deployed or production-ready until all gates pass.
