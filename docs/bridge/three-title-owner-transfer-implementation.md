# Three-title ownership transfer workflow — implementation status

This PR adds the backend workflow for title-record custodian transfer only. It does not transfer copyright or exploitation rights.

## Exact scope
- `abijithasokan@crayonspictures.com` → `streamvistaltd@gmail.com`: Jananam 1947 Pranayam Thudarunnu and Pranayam 1947.
- `picturecrayons@gmail.com` → `streamvistaltd@gmail.com`: Malayalakkara Residency.

## Fail-closed rules
- Only the three immutable title IDs are in scope.
- Source identity, account type, and Studio organization scope must exactly match the current title owner pointer.
- Recipient must be the existing verified `independent_creator` profile `streamvistaltd@gmail.com`.
- Evidence documents must be title-specific and have verified uploads.
- A title-scoped Legal Reviewer must independently approve; requester, source, recipient, evidence submitter, and evidence confirmer cannot review.
- A separate, non-conflicted Super Admin must execute after Legal approval.
- Execution locks the title and request rows, rechecks source snapshot and evidence, and updates only `owner_user_id`, `owner_account_type`, and `owner_organization_id` in one transaction with event and audit writes.
- Rights holders, rights grants, legal cases, QC, Loop publication, entitlements, payments, settlements, and Studio organization ownership are not changed.
- Malayalakkara is seeded with a non-releasable transfer hold pending a separate chain-of-title reconciliation.

## Testing findings (Testing project only)
- The recipient profile exists and is verified as an Independent Creator.
- All three title rows currently point to the Global Super Admin user ID.
- Jananam and Pranayam therefore do not match the requested Studio source account.
- The title owner account-type / organization metadata also does not reconcile with the current source profile.
- No verified title-owner records or legal evidence documents exist for these three titles.
- Consequently, no live transfer request can pass the source/evidence/legal gates at present.

## Acceptance tests
- Pure policy tests cover scope, source mismatch, account-type/organization mismatch, Malayalakkara hold, recipient validation, Legal reviewer conflict-of-interest, title assignment, and separate execution authority.
- Testing DB migration verification must confirm RLS enabled, no browser grants, the Malayalakkara hold present, and no title owner pointer changed.
- Authenticated API E2E and a positive atomicity test with isolated synthetic Testing fixtures remain release gates. Do not mark READY until those pass.

## Release status
Draft only. No Production changes, merge, or deployment are authorized.
