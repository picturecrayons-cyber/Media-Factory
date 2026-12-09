# Protected Production OCI per-asset HEAD verification

## What this adds

The manual workflow `Bridge OCI Production Per-Asset HEAD Verification` checks the exact legacy candidate key on each of the 84 asset rows for the ten allow-listed internal-test titles.

It uses only OCI Object Storage `HEAD` requests. It does not download media, list the bucket, change objects, or write to Supabase. It produces a short-lived sanitized GitHub Actions artifact containing asset IDs, key fingerprints, HTTP status, ETag, Last-Modified, Content-Length, and size comparisons. Raw object keys are never logged or included in the artifact.

The workflow runs inside the existing protected GitHub Environment `bridge-production-storage-readonly`, so the environment's reviewer gate remains in force.

## One-time setup required

1. Open the **Production** Supabase project (`mlmgugivsyoxzdgwkbpu`) → SQL Editor.
2. Run `docs/ops/bridge-oci-head-manifest.sql`. It is one read-only SELECT. The current result should be one JSON array containing 84 rows; the measured JSON payload is about 22.9 KB.
3. Copy only the `manifest_json` cell value. Do not save it in the repository, an issue, a workflow input, or a normal artifact.
4. In GitHub → Settings → Environments → `bridge-production-storage-readonly`, add an **environment secret** named `BRIDGE_PRODUCTION_ASSET_MANIFEST_JSON` and paste the JSON array as its value. Keep the existing `PRODUCTION_OCI_TENANCY_OCID`, `PRODUCTION_OCI_USER_OCID`, `PRODUCTION_OCI_FINGERPRINT`, `PRODUCTION_OCI_PRIVATE_KEY`, and `PRODUCTION_OCI_NAMESPACE` secrets in that same protected environment.
5. Dispatch `.github/workflows/bridge-oci-production-per-asset-head.yml` from the reviewed feature branch. Enter the exact bucket `bucket-20260526-1544` and exact operation confirmation `HEAD_ONLY_NO_WRITES`. Approve the protected environment gate when GitHub requests it.

The manifest is currently 22,891 UTF-8 bytes, below GitHub's per-secret size limit. The verifier independently rejects any payload above 48 KiB, any title outside the hard-coded allow-list, duplicate asset IDs or keys, and any manifest row count other than 84. If the SQL result count changes, stop and reconcile the inventory before dispatching.

## Result interpretation

- **200**: the exact legacy candidate key exists in the target OCI bucket.
- **404**: no object exists at that exact candidate key. The verifier does not guess a replacement name.
- **Other HTTP status / network error**: unverified; review access and retry only after resolving the cause.
- **Size comparison**: performed only where the legacy database has a positive declared byte size. Zero or null values remain unknown.
- **ETag**: retained as OCI response metadata only. It is not treated as a SHA-256 checksum.

A HEAD match is an object-presence check, not proof of historical ownership or asset-content identity. Do not backfill `storage_provider`, `storage_bucket`, `verified_object_key`, `storage_verified_at`, or `checksum_sha256` from this report alone. Keep Production title/rights/publication state unchanged.

## Safety boundary

This path intentionally avoids a Production migration, SQL function, new database role, DB connection secret, object GET, or any write operation. The only Production database interaction is the one-time read-only manifest SELECT; the subsequent run uses the protected encrypted environment secret and OCI HEAD requests.
