# StreamVista processing worker — reviewer checklist

- [ ] Confirm existing payment-queue migration is in canonical source control and matches the Testing DB migration ledger.
- [ ] Verify payment capture still creates exactly one entitlement and one queued job atomically.
- [ ] Review all RPCs for fixed search_path, strict lease-token checks, service-only grants and RLS.
- [ ] Verify claim uses FOR UPDATE SKIP LOCKED, stable ordering and active entitlement/payment checks.
- [ ] Verify attempts are append-only and error text is redacted/bounded.
- [ ] Verify retries are bounded, exponential-backoff scheduled and expired leases are reclaimable.
- [ ] Verify FFmpeg runs only in the dedicated worker process using argument arrays and resource limits.
- [ ] Verify source input ownership/order/project binding and OCI SHA-256 before processing.
- [ ] Verify output upload uses OCI Testing prefix and output is HEAD/read/checksum/probe verified before completed status.
- [ ] Verify idempotent object keys and idempotent completion.
- [ ] Verify entitlement revocation/refund stops work at claim and finalization.
- [ ] Verify no browser roles can select/update job data or call worker RPCs.
- [ ] Run typecheck, lint, unit tests, migration replay and worker integration tests on the exact PR head.
- [ ] Perform Testing-only end-to-end job using owner-authorized test media.
- [ ] Confirm no Production secrets/configuration/objects/deployment changed.

Do not merge or enable a Production worker until all checks pass and explicit Production release authorization is provided.
