# StreamVista Processing Worker (Testing only)

Standalone Node.js 24 worker process. It does not run inside Vercel functions.

## Required environment
- `STREAMVISTA_WORKER_ENV=testing`
- `DATABASE_URL` must resolve to Supabase project `jbymleftneggcgutlcqu` (direct DB host or pooler username tied to the same ref)
- `OCI_NAMESPACE`, `OCI_TESTING_BUCKET`, `OCI_EXPECTED_TESTING_BUCKET` (must match), `OCI_REGION`
- `OCI_TESTING_SOURCE_PREFIX` — exact prefix for verified customer source objects
- `OCI_TENANCY_OCID`, `OCI_USER_OCID`, `OCI_FINGERPRINT`, `OCI_PRIVATE_KEY`
- Optional: `WORKER_ID`, `WORKER_TMPDIR`, `WORKER_POLL_INTERVAL_MS`, `WORKER_LEASE_SECONDS`

The worker refuses a non-Testing marker, a DB URL that does not match the Testing Supabase project ref, a bucket name that differs from the expected Testing bucket, or a non-Testing source prefix. OCI output keys are confined to `streamvista-testing/<owner>/<project>/<job>/<preset>.mp4`.

## Lifecycle
1. Claim one paid order job atomically with `FOR UPDATE SKIP LOCKED`; only active entitlements and paid orders are eligible.
2. Require a same-order/project/owner verified video asset with SHA-256.
3. Download source from the configured OCI Testing source prefix; recalculate SHA-256 and byte size.
4. Execute the existing mastering preset arguments with `spawn(..., shell:false)`.
5. Probe output with ffprobe; stream-upload to OCI Testing bucket; read the object back and verify its SHA-256 and size.
6. Recheck lease + entitlement + payment before marking the processing job completed; the service order advances only to `human_review`, never directly to delivered/approved.
7. Retry transient failures with bounded exponential backoff. Stale leases are reclaimable. Refund/revocation prevents heartbeat and completion.

## Start
`npm install` in this directory, then `npm start`. Install FFmpeg and ffprobe in the worker image. No secrets are stored in the repository.

Source master assets are capped at 10 GiB in the Testing schema; generated output assets retain the existing 1 GiB cap. The worker streams OCI objects and uses a disk-backed temporary workspace rather than loading the whole source into memory.\n\n## Explicit integration gate
Bridge DIT ingest does not automatically create a customer processing entitlement. DIT-origin media must be explicitly linked to the paid service order and matching asset before it can be processed. This worker never grants DIT access or entitlements.
