# Bridge HLS packaging from OCI Primary

This is a processing step for derived streaming media. It does not upload, replace, delete or modify the original film master.

## Preconditions

- Run on a trusted worker with Node.js 24, FFmpeg and ffprobe installed.
- The worker needs enough encrypted scratch disk for one temporary master plus the HLS output. Jananam's recorded master is approximately 41.6 GB; allow substantially more free space for processing.
- Configure the existing Bridge OCI Primary credentials as environment secrets on the worker: `OCI_TENANCY_OCID`, `OCI_USER_OCID`, `OCI_FINGERPRINT`, `OCI_PRIVATE_KEY`, `OCI_REGION=ap-mumbai-1`, `OCI_BUCKET_NAME=bucket-20260526-1544`, and `OCI_NAMESPACE` when supplied by the tenancy.
- Confirm the exact source object key using the read-only OCI inventory first. Never guess or substitute an object key.

## Run

```sh
npm run package:hls:oci -- '<exact-verified-primary-object-key>' '/secure/scratch/title-hls-package' 'bucket-20260526-1544'
```

The worker streams the existing OCI object through Bridge's OCI request signer to a mode-0600 temporary file, packages a single source-capped 1080p fMP4 VOD rendition, calculates SHA-256 for every generated resource, writes `bridge-hls-manifest.json`, and removes the temporary source file. The original OCI master is not written back or duplicated in OCI.

The output directory must not already exist. Failed packaging does not authorize publication.

## Registration and delivery

The generated manifest is a resource manifest for the existing Bridge HLS package workflow. Register the manifest and resources through the authenticated DIT/HLS package workflow, upload the derived HLS resources to OCI Primary, and let Bridge perform its independent object read-back and playlist-graph validation before the package can become READY. Do not mark resources VERIFIED or packages READY by editing database rows manually.

## Release boundary

This command only reads the original OCI master and writes derived HLS files to the worker's local output directory. It does not create a Bridge package record, upload HLS outputs, change rights/QC/legal status, create a publication, grant TVOD entitlement, or publish a title. Those remain separate authorized gates.
