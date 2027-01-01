# Bridge OCI Production file-level inventory (read-only)

## Target
- OCI region: \`ap-mumbai-1\`
- Bucket: \`bucket-20260526-1544\`
- Repository: \`picturecrayons-cyber/Media-Factory\`
- GitHub Actions environment: \`bridge-production-storage-readonly\`

## Required environment secrets
Configure these secrets in the protected GitHub Environment. Never print or commit secret values.

OCI credentials:
- \`PRODUCTION_OCI_TENANCY_OCID\`
- \`PRODUCTION_OCI_USER_OCID\`
- \`PRODUCTION_OCI_FINGERPRINT\`
- \`PRODUCTION_OCI_PRIVATE_KEY\`
- \`PRODUCTION_OCI_NAMESPACE\`

Bridge DB:
- \`BRIDGE_DATABASE_READONLY_URL\` — direct or pooler PostgreSQL connection URL for a dedicated database role with SELECT only on \`bridge_assets\`, \`bridge_production_assets\`, \`bridge_dit_storage_objects\`, \`bridge_asset_versions\`, and \`bridge_titles\`. Do not use the postgres, service-role, or application write credential.

The GitHub Environment should require a human reviewer before the job can access secrets. The OCI principal should be limited to inspecting/listing objects in this one bucket. The database role must not have INSERT, UPDATE, DELETE, TRUNCATE, CREATE, ALTER, or ownership privileges.

## Run
GitHub Actions → Bridge OCI Production File Inventory (Read-only) → Run workflow.
Enter exactly \`bucket-20260526-1544\`; default safety cap is 100,000 objects. If the cap is exceeded, the job fails and does not publish partial totals as complete.

## Artifacts
- \`oci-object-inventory.csv\`: every listed object, size, storage tier, last-modified, creation date, DB references, title links and file category.
- \`oci-orphan-candidates.csv\`: no exact match in the Bridge reference tables.
- \`oci-duplicate-candidates.csv\`: MD5 matches (strong) or same basename+size (weak).
- \`oci-test-upload-candidates.csv\`: filename-keyword candidates for human review.
- \`oci-no-title-link-candidates.csv\`: objects without an exact DB title association.
- \`oci-inventory-summary.json\`: counts, bytes, categories and safety summary.

The script uses OCI ListObjects GET and HeadObject HEAD only. HEAD requests retrieve metadata headers; no media/object body is downloaded. Last-modified is read from the HEAD response. The database is opened with \`BEGIN READ ONLY\`, checked with \`SHOW transaction_read_only\`, and queried with SELECT statements only.

## Interpretation limits
- “Orphan candidate” means no exact key/path match in the enumerated Bridge tables. Review before treating as genuinely orphaned.
- Duplicate detection does not download or hash file contents. OCI-provided MD5 values are strong matches; same basename and size is only a weak candidate.
- Test classification is a filename heuristic, not proof.
- “No title link” is not proof that a file is unrelated to a film; it may be a DIT/production asset or use a legacy path.
- The UI's 26-title filter is not hard-coded. The script compares against all title-linked key records in the Production database and reports no-title-link candidates separately.

## Explicit non-actions
No object GET/download, upload, copy, rename, tier transition, restore, or delete. No database writes, migrations, title changes, QC, rights, license, entitlement, or publication changes. No changes to Jananam 1947 or Pranayam 1947.
