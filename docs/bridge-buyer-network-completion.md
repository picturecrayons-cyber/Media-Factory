# Bridge Buyer Network completion work

Implements the private Buyer Network within Super Admin → Admin Workstations → Buyers.

## Scope in this change
- Registered Buyer inventory reads canonical verified `bridge_profiles.account_type='buyer'` records and existing organizations.
- Internal Buyer ↔ Content mapping supports distinct Finished Film and Story / Concept canonical references.
- Mapping states are business-development workflow records only.
- Finished Film introduction approval requires existing licensing-ready lifecycle.
- Story / Concept introduction approval requires independent concept curation approval.
- Mapping endpoints are Admin/Super Admin only and write append-only audit events.

## Explicit limits
- Prospects are not registered Buyers; this mapping endpoint rejects prospect-only introductions.
- No Buyer invitation, account conversion, email outreach, title-access grant, payment, contract, entitlement, delivery, QC, Legal, rights, Loop publication or playback mutation is performed.
- DEAL_OPENED is not self-asserted by the mapping console. A separately authorized existing deal workflow must establish the deal relation.
- Current data model does not establish individual buyer contact persons, contact history or meeting scheduling. Those remain follow-up work requiring approved schema and UI.

## Required verification
- Exact-head CI, typecheck, lint, all unit/workflow tests and secret scan.
- Disposable PostgreSQL migration replay for the additive mapping migration.
- Authenticated Super Admin/Admin allow tests and Creator/Studio/Buyer/Investor/anonymous deny tests.
- Buyer A/B tenant isolation.
- Preview branch database must be explicitly Testing-bound. Production remains READ-ONLY / HOLD.
