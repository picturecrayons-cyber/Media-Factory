# Private title legal evidence

## Purpose
Legal agreements and chain-of-title records are private business evidence. They are not media assets, buyer catalogue content, screeners or Loop delivery objects.

## Storage and lifecycle
1. An authenticated title owner or authorized Legal/Super Admin actor requests a short-lived OCI object-write PAR.
2. The server stores a pending evidence row in `bridge_title_legal_evidence` under the dedicated `bridge/private-legal-evidence/{titleId}/` object prefix.
3. The browser uploads directly to OCI using the signed URL.
4. The server verifies the stored object with OCI HEAD, checks content type, byte size and ETag, then seals it under an immutable verified object key.
5. A verified Legal Reviewer selects the exact DRAFT rights grant supported by the document, opens the sealed file and records ACCEPT or REJECT with a reason. The decision is bound to that grant; evidence accepted for another grant cannot be reused.
6. The canonical Legal approval transition requires both a Legal-accepted signed distribution/rights agreement and a Legal-accepted chain-of-title or authorization letter bound to the exact grant being approved, in addition to the commercial rights-grant checks.
7. Accepted evidence IDs are attached to the legal-case audit record. No upload or acceptance action publishes a title. Loop TVOD drafts must also remain within the submitted WORLDWIDE territory, rights-language, TVOD exploitation and buyer-channel declarations.

## Access policy
- Creator / Studio: read and upload only for a title they own or are authorized to operate.
- Legal Reviewer: read, upload and review documents; only this role can record ACCEPT / REJECT.
- Super Admin: read and upload for operational support; cannot substitute for the Legal Reviewer's document decision.
- Buyer, Investor, QC Reviewer, ordinary Admin and Viewer: no private legal-evidence access.
- Downloads are short-lived, signed and audited. Object keys are never returned to the browser.

## Data and release boundary
The evidence tables are server-only, RLS-enabled and revoked from `public`, `anon` and `authenticated`; the server uses the service role. The evidence register is separate from `bridge_assets`, so legal documents are excluded from buyer and Loop media queries by construction.

The migration in `supabase/draft-migrations/` is source-only. It is not part of the canonical Production migration ledger and must not be applied to a hosted database without a separately approved Testing migration and verification plan.

## Failure behaviour
Missing schema, missing OCI credentials, failed object verification, missing reviewer acceptance or incomplete rights evidence must stop the workflow. No status is inferred from an upload request, a declaration, a screener URL or a file name.
