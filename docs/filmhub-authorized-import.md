# Filmhub authorized delivery import

## Scope

This workflow imports a Filmhub delivery package that the account holder has
already obtained through an authorized Filmhub delivery or recovery process.
It does **not** automate Filmhub sign-in, scrape protected pages, bypass access
controls, or retrieve preview streams as substitutes for source masters.

Filmhub documents that a standard delivery package can contain a main video,
trailer, artwork, captions, and metadata CSV. The exact package contents depend
on the title and delivery.

## Current implementation

1. Obtain the title package through the authorized Filmhub account/delivery process.
2. Extract it into a dedicated local folder without renaming the supplied assets.
3. Run the package manifest utility:

```bash
node scripts/filmhub-delivery-manifest.mjs "/path/to/filmhub-delivery-folder" --output ./filmhub-delivery-manifest.json
```

4. Review the file inventory and SHA-256 values in the generated JSON.
5. In StreamVista / Crayons Bridge, use the existing Studio DIT Agent workflow to register the manifest and upload the exact source folder.
6. The existing DIT service verifies the Primary OCI object, creates the Recovery copy, and verifies the copies independently. Do not mark an asset verified based only on a successful browser upload.
7. Keep rights, QC, publication, and release-gate states unchanged. Importing bytes is not a rights grant or publication approval.

## Guardrails

- Never place Filmhub passwords, session cookies, API tokens, or signed URLs in source code, issue comments, logs, or database metadata.
- Only ingest assets the account is authorized to retrieve.
- The manifest utility accepts common Filmhub delivery media, caption, image, and CSV formats; unexpected file types fail closed.
- Symlinks, empty files, and packages above 10,000 files are rejected.
- Production remains HOLD / NOT CERTIFIED. Validate in isolated Testing first.

## Remaining integration dependency

A direct in-product Filmhub connector requires a documented, supported Filmhub API or delivery integration and credentials provisioned through an approved secret store. No supported public download API was confirmed during this implementation. Until that is available, the supported path is authorized package delivery followed by the manifest + existing OCI DIT ingest workflow.
