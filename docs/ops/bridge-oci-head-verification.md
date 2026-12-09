# Protected Production OCI per-asset HEAD verification

## What this adds

The manual workflow `Bridge OCI Production Per-Asset HEAD Verification` checks the exact legacy candidate key on each of the 84 asset rows for the ten allow-listed internal-test titles.

It uses only OCI Object Storage `HEAD` requests. It does not download media, list the bucket, change objects, or write to Supabase. It produces a short-lived sanitized GitHub Actions artifact containing asset IDs, key fingerprints, HTTP status, ETag, Last-Modified, Content-Length, and size comparisons. Raw object keys are never logged or included in the artifact.

The workflow runs inside the existing protected GitHub Environment `bridge-production-storage-readonly`, so the environment's reviewer gate remains in force.

## One-time setup required

1. Open the **Production** Supabase project (`mlmgugivsyoxzdgwkbpu`) → SQL Editor.
2. Run `docs/ops/bridge-oci-head-manifest.sql`. It is one read-only SELECT and returns the JSON manifest, its SHA-256, row count, and byte length.
3. Confirm the result is exactly **84 rows**, **22,891 bytes**, with SHA-256 **`bececfc5446f1f74f6219c7cba99768a32bae7cb173c32347ded566b590e552a`**. If any value differs, stop and reconcile the inventory; do not change the pinned verifier hash to make a different manifest pass.
4. Copy only the `manifest_json` cell value. Do not save it in the repository, an issue, a workflow input, or a normal artifact.
5. In GitHub → Settings → Environments → `bridge-production-storage-readonly`, add an **environment secret** named `BRIDGE_PRODUCTION_ASSET_MANIFEST_JSON` and paste the JSON array as its value. Keep the existing `PRODUCTION_OCI_TENANCY_OCID`, `PRODUCTION_OCI_USER_OCID`, `PRODUCTION_OCI_FINGERPRINT`, `PRODUCTION_OCI_PRIVATE_KEY`, and `PRODUCTION_OCI_NAMESPACE` secrets in that same protected environment.
6. **Default-branch activation is mandatory.** GitHub only allows `workflow_dispatch` after this workflow file exists on the repository default branch. Keep the workflow-only PR separate from unrelated archive code, obtain review, and merge only this read-only workflow change after approval. Once the workflow is present on `main`, open Actions → Bridge OCI Production Per-Asset HEAD Verification, select the reviewed feature branch `feat/oci-readonly-per-asset-head-20261209` (or a branch containing the same reviewed verifier), enter the exact bucket `bucket-20260526-1544` and operation confirmation `HEAD_ONLY_NO_WRITES`, and approve the protected environment gate when GitHub requests it. Do not merge or dispatch while the workflow remains only on a non-default branch.

The manifest is currently 22,891 UTF-8 bytes, below GitHub's per-secret size limit. The verifier independently rejects any payload above 48 KiB, a SHA-256 mismatch, any title outside the hard-coded allow-list, duplicate asset IDs or keys, and any manifest row count other than 84.

## Result interpretation

- **200**: the exact legacy candidate key exists in the target OCI bucket.
- **404**: no object exists at that exact candidate key. The verifier does not guess a replacement name.
- **Other HTTP status / network error**: unverified; review access and retry only after resolving the cause.
- **Size comparison**: performed only where the legacy database has a positive declared byte size. Zero or null values remain unknown.
- **ETag**: retained as OCI response metadata only. It is not treated as a SHA-256 checksum.

A HEAD match is an object-presence check, not proof of historical ownership or asset-content identity. Do not backfill `storage_provider`, `storage_bucket`, `verified_object_key`, `storage_verified_at`, or `checksum_sha256` from this report alone. Keep Production title/rights/publication state unchanged.

## Safety boundary

This path intentionally avoids a Production migration, SQL function, new database role, DB connection secret, object GET, or any write operation. The only Production database interaction is the one-time read-only manifest SELECT; the subsequent run uses the protected encrypted environment secret and OCI HEAD requests.
