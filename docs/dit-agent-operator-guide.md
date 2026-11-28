# Crayons Bridge DIT Agent — operator guide

## Purpose

The Studio DIT Agent registers a camera-card source manifest, transfers original files to the OCI Primary Vault, creates a separate OCI Recovery Vault copy, and verifies both stored copies against the source SHA-256 manifest before sign-off.

## Prepare the camera-card manifest

On the DIT workstation, run:

```bash
node scripts/dit-manifest.mjs "/path/to/camera-card" --camera A --card A001 --output ./A001-source.json
```

Use camera A, B or C and a unique card label. The scanner reads the source card and hashes each file with SHA-256. It preserves relative paths in the manifest, rejects symlinks, rejects unsafe or duplicate paths, and limits a card to 10,000 files. It does not copy, move, rename or delete source footage.

Keep the original camera card and source folder intact. Do not edit the generated manifest.

## Register and transfer

In Studio → Production & DIT tools:

1. Select a finished-film record owned by the active Studio.
2. Enter camera unit, camera label, card label, shoot date, source volume and source folder.
3. Select the generated source JSON manifest.
4. Select the matching original camera-card folder in the browser.
5. Register and ingest the card.

Bridge checks the selected folder's relative paths and file sizes against the manifest before transfer. Files up to 512 MiB use a short-lived OCI Primary upload URL. Larger files use OCI multipart transfer in 64 MiB parts. A single file is limited to 200 GiB; split or repackage only through an approved DIT workflow if a source exceeds that limit. Do not modify original camera media merely to fit the uploader.

The browser sends media directly to OCI Primary. It does not send camera footage through the Bridge application server.

## Primary and Recovery verification

After each Primary upload, Bridge reads the stored object back and verifies its byte size and SHA-256 against the registered source manifest. It then copies the verified object to the separately configured Recovery bucket, reads that object back, and verifies its byte size and SHA-256 independently.

Bridge records per-file object evidence and only marks each vault copy verified when every manifest file has a matching stored object. A successful browser PUT alone is not proof of a verified copy.

## DIT sign-off

Sign-off is blocked unless:

- every source manifest file exists in OCI Primary with matching size and SHA-256;
- every source manifest file exists in the separate OCI Recovery bucket with matching size and SHA-256;
- both vault-level manifests match the registered source manifest;
- the operator confirms folder structure and original filenames are preserved;
- the operator confirms the original camera card is retained; and
- the operator enters a sign-off note.

Sign-off records the authenticated Studio DIT operator and a Bridge audit event. A signed-off session is locked against further DIT changes.

## Security and release boundaries

- Only verified users with an active Studio organization membership and role owner, admin, producer or dit can access DIT operations.
- The selected title must be a non-archived finished-film record owned by the active Studio organization. Story & Concept records are excluded.
- OCI Primary and Recovery must be configured as distinct buckets. DIT transfer fails closed if either bucket is missing or both names are the same.
- DIT sessions, source manifests and copy evidence are server-only tables with RLS enabled and browser Data API privileges revoked.
- The browser receives short-lived upload capabilities only for the manifest object being transferred. OCI credentials remain server-side.
- Every source registration, per-file Primary/Recovery verification, vault-level verification and sign-off writes a Bridge audit event.
- DIT sign-off is an ingest record only. It does not approve QC, Rights, Legal, licensing, title publication or buyer delivery.
- Preview/Testing verification must be completed with non-production OCI credentials and separate test buckets before any Production enablement. Production configuration and data are not changed by this Preview implementation.
