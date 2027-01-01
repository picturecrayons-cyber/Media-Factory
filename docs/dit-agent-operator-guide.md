# Crayons Bridge DIT Agent — operator guide

## Purpose
The DIT Agent registers camera-card source evidence, uploads original files to the OCI Primary Vault, creates an independent OCI Recovery Vault copy, reads both objects back, and checks each SHA-256 value before allowing sign-off.

## One-time source scan on the DIT workstation
The browser cannot safely calculate streaming SHA-256 checksums for very large camera files without a local hashing process. Use the included scanner to create the source manifest; it reads the card and does not move, rename, or delete footage.

```bash
node scripts/dit-manifest.mjs "/path/to/camera-card" --camera A --card A001 --output ./A001-source.json
```

Use camera A, B or C. Keep the camera card and original folder hierarchy intact. The scanner rejects symlinks and manifests larger than 10,000 files.

## Start ingest in Bridge
1. Open Studio → DIT Agent.
2. Select the finished-film record and camera unit.
3. Select the checksum manifest JSON and the original camera-card folder.
4. Bridge fills the card label, source volume and source folder label from the selected folder. Confirm the card label and shoot date.
5. Select **Start secure ingest**.

Do not disconnect or eject the source card until the ingest is complete and DIT sign-off has been recorded.

## What Bridge does automatically
- Validates the selected folder's relative paths and file sizes against the registered source manifest.
- Creates the DIT ingest session and records the source manifest digest.
- Requests short-lived OCI Primary upload URLs and uploads the original files directly from the browser.
- Reads each Primary object back and checks its size and SHA-256 against the source manifest.
- Copies each verified Primary object to the separately configured OCI Recovery Vault.
- Reads each Recovery object back and independently checks its size and SHA-256.
- Records per-file evidence and updates the session status. A failed file stops the workflow; resume the session after correcting the issue.
- Allows sign-off only after every source file is verified in both distinct vaults.

## Sign-off
The DIT operator must still confirm folder structure, original filenames and retention of the original camera card, then enter a short sign-off note. These are human attestations and must not be auto-approved.

## Security and production boundaries
- Only verified members with an active Studio organization membership and role owner, admin, producer or dit can access DIT operations.
- The title must be a finished-film record owned by the active Studio organization. Story & Concept records are excluded.
- DIT sessions, file manifests and copy evidence are server-only tables with RLS enabled and browser Data API privileges revoked.
- Every source registration, per-file verification and sign-off writes a Bridge audit event.
- OCI Primary and Recovery must be distinct configured buckets. Missing configuration or checksum mismatch blocks sign-off.
- The source manifest remains a local DIT workstation step in this version. Do not describe browser-only ingest as a complete automatic card scanner until a managed local DIT agent is implemented and tested.
