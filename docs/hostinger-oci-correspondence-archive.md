# Hostinger → OCI Correspondence Archive

## Implementation branch

`feat/hostinger-oci-correspondence-archive`

Target: existing Bridge application and existing OCI Object Storage bucket in Mumbai. This work must not create a bucket, alter mailbox contents, change production credentials, or deploy to Production.

## Current integration boundary

The existing Hostinger incoming webhook at `/api/hostinger-incoming` accepts a `message.received` notification and stores only bounded metadata. It does not provide a complete RFC822 source or attachment bytes. The Hostinger Mail connector exposes read-only operations to list folders/messages, retrieve RFC822 source, and download attachments, but its connector authentication is not an application credential that can be reused by a deployed Bridge worker.

Therefore the production worker must use a separately provisioned, mailbox-scoped Hostinger IMAP/API credential stored as a Testing-only secret. Never reuse the ChatGPT connector session, mailbox password from chat, or production credentials.

## Archive contract

- Source mailbox: `abijithasokan@crayonspictures.com`.
- Preserve each source folder path, UID, Message-ID, INTERNALDATE, raw RFC822 bytes, and attachment structure (attachments remain embedded in the RFC822 source; separate attachment objects may be added only with a stable MIME-part identity).
- Destination prefix: `correspondence-archive/hostinger/`.
- Never write outside that prefix. The worker must validate every object key before signing an OCI upload.
- Store only operational metadata and checksums in Postgres; never store message bodies, attachment bytes, credentials, bearer tokens, or raw RFC822 content in database rows or logs.
- Use SHA-256 over the exact RFC822 bytes. After OCI upload, stream the object back and compare byte count and SHA-256 using the existing `verifyObjectSha256` implementation.
- Idempotency key: source mailbox + folder path + UIDVALIDITY + UID. A folder UID alone is not stable across mailbox rebuilds; persist UIDVALIDITY from the IMAP source.
- Resume from the last fully verified item. A retry must verify an existing destination object before attempting another upload.
- No message flags, folders, message state, or mailbox content may be changed by the worker.

## Job ledger

Migration `20261208172500_hostinger_correspondence_archive_jobs.sql` creates private job and item ledgers. They are RLS-enabled, inaccessible to browser roles, and granted only to `service_role` and `postgres`. The ledger stores progress, source identifiers, destination keys, checksums, and sanitized error codes only.

## Worker stages

1. Enumerate all folders and capture UIDVALIDITY and message counts.
2. Enumerate messages in bounded pages; persist source folder + UID + Message-ID + date + source size.
3. Retrieve raw RFC822 bytes without setting `\\Seen`.
4. Compute SHA-256 and upload bytes to the fixed OCI prefix using a short-lived object-specific write PAR.
5. Read the OCI object back and verify exact byte count and SHA-256.
6. Mark an item verified only after read-back verification; advance the folder cursor only after the page is fully reconciled.
7. Produce a signed-off manifest with per-folder totals, verified totals, failures, and checksum references.

## Required configuration (Testing only)

- Hostinger IMAP host/port and a dedicated mailbox-scoped app password or supported API credential.
- OCI identity restricted to the existing bucket and the `correspondence-archive/hostinger/` object-name prefix, with only required object create/read permissions.
- Testing database URL.
- No Production credentials in Preview or local testing.

The exact Hostinger source protocol and OCI IAM policy must be validated before any live archive run. Do not assume an API connector token can be used by the application.

## Acceptance gates

- Unit tests for key-prefix enforcement, pagination/resume, UIDVALIDITY changes, duplicate handling, bounded memory, retries, and failure recovery.
- Testing-only live test with a small, explicitly selected message set.
- OCI read-back SHA-256 verification for every test object.
- Folder/message count reconciliation and manifest review.
- Independent verification before any mailbox cleanup is even considered.

## Current status

- [x] Existing OCI adapter and SHA-256 read-back verifier identified.
- [x] Existing Hostinger webhook confirmed to be metadata-only.
- [x] Hostinger read-only connector capabilities confirmed.
- [x] Isolated implementation branch created.
- [x] Private job/item ledger migration prepared.
- [ ] Dedicated Testing-only Hostinger source credential provisioned.
- [ ] Dedicated prefix-restricted OCI identity provisioned and tested.
- [ ] Worker implementation and automated tests.
- [ ] Testing-only end-to-end archive verification.
- [ ] Independent completeness review.

Production remains HOLD / NOT CERTIFIED. The mailbox remains untouched.
