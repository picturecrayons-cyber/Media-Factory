# Bridge + Loop commercial pricing implementation

## Boundary
This document and its accompanying TypeScript modules are a Testing/Preview planning foundation. They do not create invoices, payment orders, subscriptions, entitlements, settlements, or payouts. All price entries declare `checkoutEnabled: false`.

## Bridge catalogue
- Story / Concept curation: approved reference ₹1,499 + applicable GST. The reference is not a live checkout authorization.
- Creator and Studio account entry: free.
- Finished Film initial application: free; does not imply QC, Legal, rights or publication approval.
- Creator Plus ₹799/month, Studio ₹2,999/month and Buyer Professional ₹4,999/month: proposed and inactive.
- Enterprise: custom quote.
- DIT, storage, QC, mastering, subtitles, artwork and delivery: separately quoted or usage-priced.

## Loop catalogue
- ₹99 / 48-hour TVOD rental remains the existing reference offer.
- ₹49–₹79, ₹149 and ₹199–₹299 rental bands are proposals only.
- Digital purchase ₹149–₹499 is a proposal for a defined digital access licence, not copyright ownership.
- SVOD ₹79–₹199/month and annual options are proposals only.
- AVOD is future planning only.
- The existing Loop payment-free rental PR and server-side checkout gates remain authoritative. This pricing foundation does not enable checkout or add payment-provider calls.

## Accounting boundaries
Bridge and Loop are separate platform ledgers. Bridge membership, curation, technical services, storage, DIT and licensing commission are separate streams. Loop rental, digital purchase, subscription and advertising are separate streams. A transaction is not revenue merely because an offer exists; only reconciled provider collections are recognized.

All money is stored/calculated in integer paise. GST is not inferred: Finance must supply a verified rate and tax treatment. Gateway fees, refunds, chargebacks, direct costs and rights-holder settlements remain separate deductions/liabilities. Settlement percentages must come from an executed title-specific agreement; no default 80/20 split is assumed. Calculations never authorize payouts.

## Release gates before activation
1. Finance confirms tax classification, GST rate, invoicing and refund treatment per product.
2. Finance verifies gateway fees, settlement timing, refunds and chargeback handling.
3. Product owner confirms each paid feature exists and support obligations/costs are measured.
4. Finance configures a versioned rate in the existing Bridge commercial control plane with a separate explicit activation decision.
5. Loop offers require rights scope, territory, window, title eligibility, payment verification and playback entitlement tests.
6. Independent review and authenticated Testing E2E pass.
7. Separate Production release approval is obtained.

No Production DB, payment provider, secrets, rights, publication, entitlement, or deployment changes are authorized by this work.
