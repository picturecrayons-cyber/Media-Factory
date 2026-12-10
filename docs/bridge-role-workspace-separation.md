# Crayons Bridge role and viewing boundaries

## Three separate experiences

- **Bridge Reviewer Workspaces** are private to verified internal Bridge staff identities (`bridge_profiles.internal_role`). Public Creator, Studio, Buyer and Loop subscriber accounts never receive these permissions.
- **Buyer Screening Room** is the commercial evaluation workspace for verified Buyer accounts. Buyer screening activity is not QC, legal review, rights approval or publication authorization.
- **Crayons Loop OTT Viewing** is the consumer playback experience on the separate Loop website. Playback authorization and consumer entitlements are checked independently from Bridge review.

## Internal role boundaries

| Internal role | Queue / purpose | Explicit permission boundary |
|---|---|---|
| QC Reviewer | Technical master, video, audio, subtitle and artwork checks | `title.qc_review`; may not approve rights or commercial terms |
| Legal Reviewer | Ownership, chain of title, executed agreements and rights scope | `title.rights_review`; may not perform QC or commercial approval |
| Licensing Manager | Territory, language, exploitation, validity, exclusivity and revenue-share evidence | `title.commercial_review`; read-only commercial inspection, no legal approval or publication |
| Finance | Payment, refund, fee/tax and settlement reconciliation | `finance.read`, `finance.record_settlement`; no rights or publication authority |
| Admin | Internal operations and staff invitations | No QC or Legal approval unless separately assigned the reviewer role |
| Super Admin | Founder control plane and explicit elevated permissions | All sensitive actions remain audited and subject to workflow gates |

The `/internal` route renders role-specific Reviewer Workspaces for QC, Legal, Licensing Manager and Finance. Its data endpoint returns only the caller's role queue. QC and Legal decisions are rechecked server-side through existing permission checks.

## Access rules

- Internal reviewer identities are invited through the existing Bridge internal invitation workflow; no public signup role is added.
- Reviewer title reads are stage-scoped: QC sees `QC_REVIEW`, Legal sees `RIGHTS_REVIEW`, Licensing sees licensing-stage titles, and Finance sees buyer/licensed/delivered titles.
- Buyer accounts cannot call internal reviewer APIs or enter `/internal`.
- Loop consumers remain on the separate Loop site; they do not get Bridge reviewer permissions.
- A Buyer screener view, where enabled for an authorized title, remains a commercial preview only. It cannot create QC, Legal, rights or publication decisions.
- No role assignment, rights approval, publication, payment or Production database change is performed by this UI separation alone.

**Implementation status note:** the current Buyer route provides catalogue discovery and licensing. A production Buyer Screening Room still requires its own per-buyer, per-title screener grant, expiry, revocation and playback authorization workflow. Do not treat a buyer catalogue record or licensing entitlement as screener access.
