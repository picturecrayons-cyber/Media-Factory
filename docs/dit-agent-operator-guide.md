# Crayons Bridge DIT Agent — operator guide

## Purpose

The Studio DIT Agent registers a camera-card source manifest, transfers exactly one cloud copy of original files to OCI Primary, and verifies a second independent copy on a physical HDD. The HDD copy is made and retained by the production/DIT team; Bridge does not create a second OCI copy.

## Prepare the camera-card manifest

On the DIT workstation, run:

```bash
node scripts/dit-manifest.mjs "/path/to/camera-card" --camera A --card A001 --output ./A001-source.json
```

The scanner reads the source card and hashes each file with SHA-256. It preserves relative paths, rejects symlinks and unsafe or duplicate paths, and limits a card to 10,000 files. It does not copy, move, rename or delete source footage.

Keep the original camera card and source folder intact. Do not edit the generated manifest.

## Generate the physical HDD manifest

After the independent copy to the HDD is complete, run the same streaming scanner against the HDD copy. Use a separate output filename:

```bash
node scripts/dit-manifest.mjs "/path/to/DIT_BACKUP_01/card-folder" --camera A --card A001 --output ./A001-hdd.json
```

Save the HDD manifest outside the copied camera-card folder. The script streams each file through SHA-256 and records relative paths, byte counts and checksums. It does not upload media or modify the HDD copy.

## Create the two copies

1. In Studio → Production & DIT tools, select a finished-film record owned by the active Studio.
2. Enter camera unit, camera label, card label, shoot date, source volume and source folder.
3. Select the generated source JSON manifest and the original camera-card folder.
4. Independently copy the complete card contents to the designated physical HDD. Preserve relative folder paths and filenames.
5. Generate a second manifest by running the scanner against the copied folder on the physical HDD; save it outside the media folder.
6. Enter the HDD/drive label and select both the source manifest and the HDD manifest in the Studio DIT Agent.
7. Register and ingest the card.

Bridge checks selected source paths and sizes against the registered manifest before transfer. Files up to 512 MiB use a short-lived OCI Primary upload URL. Larger files use OCI multipart transfer in 64 MiB parts. A single file is limited to 200 GiB. Camera media is sent directly from the browser to OCI Primary, not through the Bridge application server.

## Verify OCI Primary and physical HDD

After upload, Bridge reads each OCI Primary object back and verifies its byte size and SHA-256 against the source manifest.

The DIT workstation scanner reads the physical HDD copy using streaming SHA-256, so it does not load entire camera files into browser memory. The Studio interface sends only the generated manifest metadata to Bridge; HDD footage is not uploaded. The server compares every relative path, byte size and SHA-256 value with the registered camera-card manifest. A matching file count or operator checkbox alone is not proof.

Do not select the camera card as the HDD copy. The second copy must be independently stored on the designated physical HDD.

## DIT sign-off

Sign-off is blocked unless:
- every source file exists in OCI Primary with matching size and SHA-256 read-back evidence;
- the selected physical HDD folder has matching relative paths, sizes and SHA-256 values for every source file;
- the HDD manifest digest, file count and total bytes match the registered source manifest;
- the operator confirms folder structure and original filenames are preserved;
- the operator confirms the original camera card is retained; and
- the operator enters a sign-off note.

An incomplete or mismatched HDD copy must remain pending. A signed-off session is locked against further DIT changes. The physical HDD itself remains under the production team's custody and physical protection procedures.

## Security and release boundaries

- Only verified users with an active Studio organization membership and role owner, admin, producer or dit can access DIT operations.
- The selected title must be a non-archived finished-film record owned by the active Studio organization. Story & Concept records are excluded.
- OCI Primary is the only Bridge-managed cloud copy for this DIT workflow. No OCI Recovery bucket or second OCI object copy is required.
- DIT sessions, source manifests and HDD verification evidence are server-only tables with RLS enabled and browser Data API privileges revoked.
- OCI credentials remain server-side. The browser receives short-lived upload capabilities only for the manifest object being transferred.
- Source registration, per-file Primary verification, physical HDD verification and sign-off write Bridge audit events.
- DIT sign-off is an ingest record only. It does not approve QC, Rights, Legal, licensing, title publication or buyer delivery.
- Preview/Testing verification must use non-production OCI credentials and a real DIT workstation with a physical HDD before Production enablement. Production configuration and data are not changed by this Preview implementation.