# Bridge Cloudflare Preview — Verification Report

Date: 2026-12-29

## Scope

Repository: `picturecrayons-cyber/Media-Factory`  
Branch: `cloudflare/bridge-preview`  
Pull request: #983

## ₹0 cost target — official pricing checked

Cloudflare's current official documentation states:

- Workers Free: 100,000 requests per day across Worker scripts and 10 ms CPU per request.
- Hyperdrive is included in Workers Free with 100,000 database queries per day. Queries include reads, writes and schema statements. The daily allowance resets at 00:00 UTC; excess operations fail at the Free-plan limit.
- Workers Paid starts at $5/month. This project must not upgrade to it.
- Cloudflare Free zone features may cover DNS, CDN and basic DDoS protection; paid add-ons must remain disabled.
- R2 is not appropriate for the 50 TB primary media vault. OCI remains the primary media object store.

Official sources:
- [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
- [Hyperdrive pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/)
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [Cloudflare plans](https://www.cloudflare.com/plans/)

This verifies that Hyperdrive is not inherently a paid-only dependency. It does **not** verify the user's Cloudflare account plan, active subscriptions, invoice balance or actual usage. An authorized account audit is still required before claiming the account bill is $0.

## Repository and local Worker verification — previously PASS

The recorded GitHub Actions CI run `46679947896` (run #6211) completed with conclusion `success` on the previously tested runtime commit `bf4c237a3fcb5ce897253f6ca4d2b609364e915b`.

| Job / check | Recorded result |
|---|---|
| npm lockfile regeneration and `npm ci` | PASS |
| Existing Vercel-targeted build | PASS |
| TypeScript and Bridge lint | PASS |
| Existing Bridge test suite and secret scan | PASS |
| Supabase migration replay in isolated CI stack | PASS |
| PostgreSQL workflow tests | PASS |
| Cloudflare Preview config and Testing-only binding guard tests | PASS |
| Cloudflare Vite Worker build | PASS |
| Cloudflare Worker-specific TypeScript check | PASS |
| Cloudflare request-context and mail adapter unit tests | PASS |
| Local `workerd` Worker smoke with isolated ephemeral PostgreSQL | PASS |

The local Worker smoke returned the expected Testing target and completed `SELECT` plus a read-only transaction against the CI PostgreSQL service. It did **not** connect to the Supabase Testing project through a real Cloudflare Hyperdrive resource.

The current documentation-only cost-guardrail commit has not yet been re-verified by a new CI run.

## Implemented in this branch

- Separate Cloudflare Worker entrypoint at `src/worker.ts`; the existing Node/Vercel server entrypoint remains separate.
- Cloudflare-only Vite build mode; existing Vercel Nitro build path remains.
- Testing-only Hyperdrive resolver validates the explicit Testing target, approved Supabase project ref, Supabase URL and PostgreSQL connection-string protocol. Missing or mismatched configuration fails closed.
- Server database factory consumes the request-scoped Hyperdrive connection in Cloudflare build mode; the Hyperdrive SQL client is closed with request lifecycle cleanup.
- Request-context and Hyperdrive lifecycle tests cover concurrent creation, failures and cleanup.
- Hostinger HTTP Mail API adapter exists for Workers. SMTP is not used by the Worker path. Without its API token, mail fails closed and should remain disabled for Preview.
- Worker smoke route is token-protected and read-only.

## External platform checks — BLOCKED / NOT VERIFIED

### Cloudflare

- No authenticated Cloudflare account session is available in this execution.
- No real Hyperdrive resource has been provisioned for Supabase Testing.
- `wrangler.jsonc` intentionally has no fake Hyperdrive ID. The local-only `wrangler.test.jsonc` uses a test binding override with ephemeral PostgreSQL.
- No remote `workers.dev` deployment or remote HTTP/Hyperdrive smoke test has occurred.
- Preview secrets for OCI and any optional HTTP mail token have not been configured in Cloudflare secret storage.
- Account billing, plan, active subscriptions, invoice balance, Workers requests and Hyperdrive query usage remain unverified.

### Vercel

The previously recorded combined GitHub commit status reported `Vercel – bridge` and `Vercel – media-factory` as account-deployment-blocked. This is an external account restriction, not proof of a failing repository build. No Vercel Production deployment was initiated by this PR.

### Application workflows

The local Worker smoke does not certify these live integrations:
- Supabase Auth, cookies/session callbacks and role isolation against the remote Testing project.
- OCI upload signing, download signing, checksum and protected streaming in the remote Worker runtime.
- Bridge-to-Loop publication-grant eligibility and playback for an approved title.
- Razorpay Test Mode order/payment/webhook flow.
- Hostinger HTTP mail delivery (optional for the initial launch; keep disabled until configured and tested).

Existing Supabase Testing review findings still require a targeted security review: the public catalogue SECURITY DEFINER RPC grants, leaked-password protection setting, permissive-policy warnings and the recorded row-security log error. No policy/auth changes were made as part of this Preview branch.

## Required next gates

- [ ] Obtain authorized Cloudflare account access and verify the Free plan, billing overview, invoices and active subscriptions.
- [ ] Confirm account-wide Workers requests stay below 100,000/day and each request fits the 10 ms CPU limit.
- [ ] Create a dedicated Hyperdrive resource connected only to Supabase Testing project `jbymleftneggcgutlcqu`; keep database statements within 100,000/day.
- [ ] Add the real resource ID as the `HYPERDRIVE` binding in deployment configuration.
- [ ] Configure only Preview-scoped secrets outside source control. Never use Production Supabase ref `mlmgugivsyoxzdgwkbpu` or Production credentials.
- [ ] Deploy only to the Cloudflare-managed `workers.dev` hostname and verify remote HTTP smoke, database SELECT, transaction and cleanup without upgrading to Workers Paid.
- [ ] Verify remote Supabase Auth/session/RBAC, OCI media operations and protected playback.
- [ ] Verify Razorpay Test Mode only; no live transaction.
- [ ] Keep outbound mail disabled unless the HTTP API secret is deliberately configured and delivery tested.
- [ ] Resolve Vercel account deployment restriction separately; then restore `crayonsloop.in` to the Loop Vercel project after preserving and checking existing Hostinger DNS records.
- [ ] Confirm Bridge publication grants, rights scope/windows and Loop catalogue eligibility for each intended title.

## Safety and release status

- PR #983 remains Draft and unmerged.
- No Cloudflare remote deployment, custom domain or route was created.
- No Vercel Production deployment, DNS change, billing/payment mutation, Production DB/schema/data change, mail send, live Razorpay transaction or rights approval was performed.
- `crayonspictures.com` remains untouched.
- Production release remains HOLD until remote platform and end-to-end gates have actual evidence.

## Official implementation references

- Cloudflare: [Migrate TanStack Start from Vercel to Workers](https://developers.cloudflare.com/workers/static-assets/migration-guides/vercel-to-workers/tanstack-start/)
- Cloudflare: [Connect to PostgreSQL with Hyperdrive](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/)
- Cloudflare: [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
- Cloudflare: [Hyperdrive pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/)
- TanStack: [Hosting guide](https://tanstack.com/start/latest/docs/framework/react/guide/hosting)
