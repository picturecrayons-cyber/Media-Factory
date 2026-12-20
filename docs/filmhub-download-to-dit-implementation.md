# Filmhub authorized package to DIT implementation

## Purpose

Provide a vendor-independent path for a Studio operator to bring an authorized Filmhub delivery package into the existing Bridge DIT workflow. PDM Pro is optional and is not a runtime dependency. This workflow is compatible with Intel Macs because it uses the existing browser and Node.js-based manifest utility, subject to the operator's locally installed Node.js runtime.

## Where it runs

- GitHub: source changes, code review and CI.
- Bridge Preview: authenticated DIT workspace and ingest API.
- Operator workstation: authorized package download, manifest generation and browser-based upload.
- Oracle OCI Mumbai: Primary and Recovery object storage.
- Crayons Loop Preview: consumes only Bridge-verified, entitled and publication-approved assets.

No media masters are uploaded through Vercel deployment artifacts or application server request bodies.

## Workflow

1. Operator obtains the delivery package using their authorized Filmhub account/delivery process.
2. Operator extracts it into a dedicated local directory without renaming source assets.
3. Run `node scripts/filmhub-delivery-manifest.mjs <package-folder> --output filmhub-delivery-manifest.json`.
4. In Bridge Preview, an authenticated Studio owner/admin/producer/DIT selects the finished-film record, source manifest and matching source folder in the existing DIT Agent Desk.
5. Bridge registers the manifest, checks file count, relative paths and byte sizes, and issues short-lived OCI upload URLs for the Primary bucket.
6. Browser uploads each source file directly to OCI. Bridge independently checks object size and SHA-256 against the registered manifest.
7. The Bridge server copies each verified Primary object to the distinct Recovery bucket and independently verifies Recovery size and SHA-256. A file is not complete until both copies match.
8. Bridge records the two-copy evidence and allows DIT sign-off only when every manifest entry has matching verified Primary and Recovery objects.
9. Only the existing Bridge asset-provenance path may mirror verified OCI assets to title assets. Rights, legal, QC, publication and entitlement gates remain separate and unchanged.
10. Loop Preview may consume only Bridge-authorized assets with valid provenance and the existing publication/entitlement checks. HLS packaging must be separately generated and validated; ingest or upload alone does not mean playback-ready.

## Security requirements

- No Filmhub passwords, session cookies, bearer tokens or signed delivery URLs are stored in source, logs, issue comments or database metadata.
- Do not scrape authenticated Filmhub pages or bypass provider controls.
- Use the existing short-lived OCI signed-upload URLs. Never proxy large media through Vercel functions.
- Require authenticated Studio membership and title ownership for DIT sessions.
- Preserve relative paths and original filenames; reject symlinks, empty files, unsupported types and excessive file counts.
- Do not claim a copy is verified based solely on browser upload success.
- Keep all Testing/Preview secrets and database connections isolated from Production.

## Important status distinction

Manifest generated != media uploaded.
Primary upload complete != Primary verified.
Primary verified != Recovery verified.
Both copies verified != DIT sign-off.
DIT sign-off != rights approval, QC pass, publication approval, entitlement, HLS readiness or playback certification.

## Validation checklist

- [ ] Existing manifest unit tests pass.
- [ ] Bridge exact-head CI passes.
- [ ] Testing database migration/replay checks pass where migrations are changed.
- [ ] Preview Studio operator can register a real authorized test package.
- [ ] Browser upload and server-side Primary SHA-256 validation pass.
- [ ] Recovery copy is created server-side and independently SHA-256 verified.
- [ ] Sign-off is blocked for any missing/mismatched object.
- [ ] Bridge asset provenance remains unchanged until verified ingest.
- [ ] Loop rejects assets lacking Bridge provenance, publication and entitlement.
- [ ] HLS package is separately produced and validated before any playback-ready state.
- [ ] Production credentials, rights, QC, legal approvals, publication and release gates remain untouched.

Production remains HOLD / NOT CERTIFIED until independent release certification.
