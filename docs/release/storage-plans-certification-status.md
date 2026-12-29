# Crayons Bridge Storage Plans — Release Certification Evidence

**Status:** NOT CERTIFIED — PRODUCTION HOLD / READ-ONLY / NO-GO  
**Evidence date:** 2026-12-29  
**Scope:** Customer-owned Creator/Studio workspace storage only. This is separate from title ingest assets, DIT storage, title rights, QC/Legal decisions and Loop publication.

## Release rule

No customer-facing storage checkout, paid capacity allocation, tariff activation, Production migration or Production deployment is permitted until every mandatory gate below is independently evidenced and the Founder has separately approved the final tariff and Production release.

A passing CI run is not a customer payment E2E test, profitability certification, provider-side quota proof, or Production deployment certification.

## Migration reconciliation — SOURCE RESTORED; LOCAL REPLAY PENDING

Read-only Production inspection of Supabase project `mlmgugivsyoxzdgwkbpu` returned **112** rows in `supabase_migrations.schema_migrations`, from version `20260925141006` through `20261224114046`.

The historical reconciliation manifest previously declared 106 entries. Six additional Production ledger rows were missing from the repository source directory. Their original SQL statements were recovered from the Production migration ledger's `statements` column, joined with LF exactly as the repository replay manifest specifies. The six canonical SQL files have now been restored on this non-production branch. Each restored file was fetched back from GitHub and compared byte-for-byte at the text level with its Production statement source; the byte count and SHA-256 were independently computed from the stored Production statements.

| Production version | Restored source file | Bytes | SHA-256 |
|---|---|---:|---|
| 20261214084802 | bridge_table_privilege_least_privilege_20261214.sql | 1,179 | `8cb7005a903b607b573518002470962e6ba125d02d4f0f6ed58b2ca3ff0edc75` |
| 20261214190235 | bridge_business_enquiries_service_availability_20261214.sql | 3,684 | `c3746d3ec476f2c6a371e1584966bb424d553d9b7fd05fde51cbad485b0b7212` |
| 20261215094143 | loop_rental_fulfillment_readiness_fail_closed_20261215.sql | 3,260 | `2387436c5dc7d79af78116dd95ac6350f0bb8e65bc3ffdaee25901fb7411adba` |
| 20261217211137 | bridge_loop_hls_package_resource_registry_20261217.sql | 12,621 | `eef9bb7346de7d937bce5206cf4a4ede12cde2c4328dc7ce43c4dc59a2d8da7b` |
| 20261218085917 | bridge_title_agreement_schema_reconciliation.sql | 9,304 | `63d0933eec270f5c75c1ea4b48d3ec5e88ca65ed6068a6fc7b83daed4b1f573a` |
| 20261224114046 | deduplicate_public_loop_catalog_by_loop_title.sql | 5,707 | `ac6cce962f4c6ebe9f3d6cfcc5f5bccf094239b77f80e91a64b192b88b69d8bd` |

The historical manifest is now **112 entries / 293,560 SQL bytes**, matching the Production ledger's 112 version/name pairs. The replay runner and its regression test have been updated from 106 to 112 expected historical migrations.

**Remaining verification:** the updated exact-head CI must complete the full disposable local Supabase replay and candidate migration replay. Until that succeeds, migration-source reconciliation is PASS, but full migration replay certification remains NOT VERIFIED. No migration was applied to Production.

Read-only schema checks still show the customer workspace storage tables absent in Production. The two customer storage candidate migrations remain unmerged/unapplied and are not part of the 112-entry historical Production ledger.

## Economics model — PARTIAL IMPLEMENTATION, NOT PROFITABILITY CERTIFIED

This branch adds a pure calculation module at `src/lib/bridge/storage-economics.ts` and tests at `src/lib/bridge/storage-economics.test.ts`. It calculates monthly cost and contribution margin using explicit inputs for:
- OCI Standard, Infrequent and Archive storage tiers;
- Infrequent retrieval and Archive restore;
- network egress and request charges;
- compute, database, backup/replication, security/monitoring and support/operations;
- payment processing and contingency;
- occupancy, tier mix, retrieval/restore and egress stress cases;
- a configurable minimum contribution-margin floor.

It fails closed if the tier mix is invalid, the plan price/capacity is non-positive, no stress scenario is supplied, contribution is non-positive, or the minimum margin floor is missed.

**Code verification note:** the first CI run for this branch failed TypeScript checking because of escaped newline characters in the scenario-validation block. That syntax was corrected in commit `b64c264a08d4e57ee9f7fc02148aefdf089f0acb`. The exact latest head has successful Vercel Preview statuses, but no new GitHub CI run is recorded for that exact SHA; TypeScript, lint, full tests and disposable migration replay therefore remain NOT VERIFIED after the fix.

**Important:** the calculator is not yet connected to Finance-approved, source-evidenced cost inputs or plan activation. No scenario result from illustrative test fixtures is a claim of actual profitability. Finance must populate verified current vendor prices, actual usage distributions, tax/accounting treatment and fully loaded operating costs, then run realistic and downside cases for each proposed plan and add-on.

Founder-supplied OCI estimates previously recorded for planning (Standard ₹2.37099/GB-month; Infrequent ₹0.9298/GB-month plus ₹0.9298/GB retrieved; Archive ₹0.241748/GB-month with 90-day minimum retention) remain unverified vendor inputs. Archive restore charge and network egress must be confirmed from the actual OCI contract/region/rate card. Do not treat these estimates as complete costs.

## Payment, refunds, invoices and lifecycle — NOT COMPLETE

The draft checkout backend creates a Razorpay order and is intended to grant capacity only after a server-verified captured payment matching order, amount, currency and payer. Storage-specific handling still requires tested and implemented:
- full and partial refund mapping and entitlement suspension/revocation rules;
- chargeback and chargeback reversal handling;
- invoice/tax invoice and customer receipt generation/delivery;
- failure, cancellation, duplicate event, webhook replay and out-of-order event handling;
- customer usage dashboard and usage reconciliation;
- overage policy and customer consent before extra charges;
- Archive restore request, pricing disclosure, restore state and billing;
- expiry, grace period, cancellation and manual renewal;
- customer notifications and support/audit history.

Automatic renewal is not implemented and must not be advertised.

## Provider-enforced upload-size protection — NOT VERIFIED

The current workspace upload foundation reserves quota, issues an OCI upload URL, and verifies the stored object size after upload. Post-upload verification/quarantine does not prove that an oversized object was blocked before transfer or that egress/request charges were prevented.

Before release, demonstrate a provider-enforced byte limit or a server-controlled upload path that enforces the maximum before accepting the full payload. Test direct PUT, multipart upload, retries, content-length tampering, parallel requests, expired reservations and oversized transfer attempts. If the OCI upload mechanism cannot enforce the limit, keep customer uploads disabled until a suitable architecture is implemented.

## Identity, isolation and security — NOT FULLY VERIFIED

Required isolated non-production tests:
- verified Creator can buy and upload only within their own workspace;
- active Studio Owner can buy for the correct Studio;
- Studio Admin, Buyer, Investor, unverified and internal accounts cannot buy or upload through customer storage;
- cross-Creator and cross-Studio read/write denial;
- browser clients cannot read or mutate server-only plan, entitlement, reservation, object-pointer or usage-ledger tables;
- concurrent reservations cannot exceed entitlement quota;
- payment capture, webhook retry and replay cannot duplicate capacity;
- refund, chargeback, expiry and cancellation cannot leave usable capacity;
- object ownership and final byte size are based on provider verification, not browser declarations.

Independent security review and signed evidence are still required.

## Current release classification

| Gate | Status |
|---|---|
| Production migration source reconciliation | PASS — all 112 ledger sources accounted for; local replay pending |
| Storage economics calculator | PARTIAL PASS — implementation added; real inputs/stress results not verified |
| Final prices | NOT APPROVED |
| Applicable tax configuration | NOT VERIFIED |
| Payment capture and entitlement code path | PARTIAL PASS — draft only; no E2E |
| Refund/partial refund/chargeback | NOT COMPLETE |
| Receipt/invoice | NOT COMPLETE |
| Usage/overage/archive restore/expiry/manual renewal | NOT COMPLETE |
| Provider-enforced upload-size protection | NOT VERIFIED |
| Creator/Studio payment-to-usage E2E | NOT VERIFIED |
| RLS and account isolation | NOT FULLY VERIFIED |
| Independent security review | NOT COMPLETE |
| Production migration/deployment | NOT APPROVED; NOT DEPLOYED |

## Production safety statement

No Production migration was applied, no Production deployment was made, no plan price was activated, no customer checkout was enabled, no customer payment was collected and no customer capacity entitlement was granted during this inspection and implementation work.

**Certification decision: NOT CERTIFIED. Production remains HOLD / READ-ONLY / NO-GO.**
