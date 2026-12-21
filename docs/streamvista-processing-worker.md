# StreamVista Processing Worker — implementation contract

Status: Draft / Testing-only. No Production worker is enabled by this change.

## Existing integration points

- Customer payment capture in the Testing database already atomically creates one active row in `streamvista_processing_entitlements` and one `queued` row in `streamvista_processing_jobs`.
- The current job row contains order, entitlement, owner, project, service, quantity, status, attempt_count, created_at and updated_at.
- The separate legacy `streamvista_jobs` table belongs to the Bridge Media OS workflow. It is not interchangeable with `streamvista_processing_jobs`.
- Mastering presets and FFmpeg argument construction live in `src/lib/bridge/mastering.ts`.
- OCI sign/verify/copy operations live in `src/lib/bridge/oci-object-storage.server.ts`.
- The current mastering desk runs FFmpeg on a Super Admin workstation; it is not an automated worker.

## Worker architecture

The worker is a separate Node.js process/container, not a Vercel request handler. It must run outside serverless request time limits and must be deployable against the Testing Supabase project only.

1. Poll/claim: a server-only Postgres RPC atomically claims one eligible queued job using row locking with `SKIP LOCKED`, sets a unique lease token, worker id, lease expiry and heartbeat timestamp. A worker may only process rows whose entitlement is active and whose order payment status is paid.
2. Idempotency: each output key is deterministic from project id, order id, job id and rendition profile. Reclaiming an expired lease must not create duplicate outputs.
3. Input resolution: only verified project assets attached to the same order/project/owner are eligible. The input object must be under the configured OCI Testing prefix, have a recorded positive byte size and SHA-256, and pass a fresh object HEAD/read checksum verification before FFmpeg starts.
4. Execution: use the existing mastering preset/argument builder; invoke the locally installed FFmpeg binary with argument arrays (never shell-concatenate user input). Limit concurrency, CPU and disk usage. Never download or transcode inside a Vercel function.
5. Output: write only to the configured OCI Testing output bucket/prefix using server-side OCI credentials. Verify output byte size, content type, media probe data and SHA-256 after upload. Persist output object key and checksum only after independent verification.
6. State: `queued → running → verifying → completed`. Non-retryable validation/input failures become `failed`; transient OCI/network/worker failures go to `retry_wait` with exponential backoff and bounded attempts. Expired leases are reclaimable. Every transition updates timestamps and an append-only attempt/event record.
7. Security: no browser table grants. RPC execution is server-only; worker authenticates with its own Testing-only service credential. Never expose OCI keys or service credentials to browser code.
8. Cancellation/revocation: do not start jobs with revoked entitlements. Recheck entitlement and order payment before claiming and immediately before output commit. If revoked during processing, discard uncommitted output and record a cancellation outcome.
9. Monitoring: structured logs include job id, attempt, worker id, phase, elapsed time and error code; never log credentials, signed PAR URLs, raw source media or private keys.

## Required database additions

The migration must extend, not replace, the existing payment queue. Add:
- lease_token, worker_id, lease_expires_at, heartbeat_at
- next_attempt_at, max_attempts, last_error_code, last_error_message (bounded/redacted)
- started_at, completed_at, output_object_key, output_byte_size, output_sha256, output_content_type
- optimistic updated_at handling and constraints/indexes for claim order and lease expiry
- `streamvista_processing_attempts` append-only table for attempt start/end, phase, outcome, durations and redacted error codes
- server-only `claim_streamvista_processing_job`, `heartbeat_streamvista_processing_job`, `complete_streamvista_processing_job`, `retry_streamvista_processing_job`, `fail_streamvista_processing_job` RPCs with strict lease-token matching
- no policy/grant to anon or authenticated; service-only execution and RLS

Do not apply this migration until the canonical SQL source for the existing payment queue has been recovered and a clean Testing migration replay passes.

## E2E acceptance gates

- Duplicate pollers never claim the same job concurrently.
- Worker crash after claim is reclaimed after lease expiry.
- Crash during encode retries safely and does not expose partial output.
- Payment refund/entitlement revocation blocks claim and finalization.
- Missing or mismatched source checksum fails closed.
- Output checksum/size/probe mismatch fails closed and never marks completed.
- OCI timeout/network failure retries with bounded exponential backoff.
- A second completion call is idempotent and cannot create a duplicate output.
- RLS/authorization checks prove no browser role can read/update jobs or attempts.
- Preview deployment and Testing-only worker logs prove the worker uses only Testing DB and OCI buckets.

## Current blockers

- The migration that created `streamvista_processing_jobs` in Testing is not present in the accessible `Media-Factory` main tree, so its canonical SQL source must be recovered before extending it.
- Dedicated Testing OCI credentials/prefix and Testing DB worker credential are not confirmed.
- No authorized test input media/manifest has been provided.
- Full Studio Cloud source recovery remains separate; this worker does not recreate `src/apps/web`.
- Production remains HOLD / NOT CERTIFIED. No Production secret, configuration, object or deployment change is allowed.
