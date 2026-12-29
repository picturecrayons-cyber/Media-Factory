# Crayons Bridge DIT Agent — operator guide

## Purpose
The DIT Agent registers camera-card source evidence, uploads original files to the OCI Primary Vault, creates an independent OCI Recovery Vault copy, reads both objects back, and checks each SHA-256 value before allowing sign-off.

## Managed local DIT Agent
The local companion scans the camera card and calculates SHA-256 with streaming file reads. It does not load whole camera files into memory and never moves, renames or deletes footage.

Run it on the DIT workstation using the exact public Bridge origin (the same origin shown in the browser address bar):

```bash
node scripts/dit-agent-local.mjs "/path/to/camera-card" --camera A --card A001 --origin "https://YOUR-BRIDGE-ORIGIN"
```

Use camera A, B or C. The agent binds only to 127.0.0.1 on a random port, generates a one-time 256-bit pairing token, and allows the configured Bridge origin only. Keep the terminal open while Bridge imports the scan. Stop it with Ctrl+C after the handoff. Symlinks are rejected; a card is limited to 10,000 files. A file that changes during hashing fails the scan.

## Start ingest in Bridge
1. Open Studio → DIT Agent and select the finished-film record.
2. Run the local DIT Agent command above on the workstation connected to the camera card.
3. Copy the local endpoint and one-time pairing token printed by the agent into Bridge, then select **Connect and import scan**.
4. Select the original camera-card folder in Bridge so the browser can upload the original media. It must be the same card scanned by the local agent.
5. Confirm the detected card label and shoot date, then select **Start secure ingest**.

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
- The local DIT companion is an opt-in workstation helper. The operator must start it and pair it with Bridge; this is not a silently installed background service or a signed desktop installer.
- The browser still requires the original card folder selection for the existing OCI upload flow. The JSON manifest file upload is removed; manifest handoff uses the one-time local pairing token and an origin-restricted loopback endpoint.
- Do not call this a fully managed desktop installation until packaging, OS-level signing, installer/update flow and workstation acceptance tests are complete.
