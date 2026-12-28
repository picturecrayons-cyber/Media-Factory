# Crayons Bridge localisation implementation

## Owner-approved target

Support English and all 22 languages in the Eighth Schedule of the Constitution of India. Roll out translations in verified stages; do not advertise a language as available until its end-to-end copy and accessibility checks pass.

## Language registry

The target registry is:
- English (en)
- Assamese (as)
- Bengali (bn)
- Bodo (brx)
- Dogri (doi)
- Gujarati (gu)
- Hindi (hi)
- Kannada (kn)
- Kashmiri (ks)
- Konkani (kok)
- Maithili (mai)
- Malayalam (ml)
- Manipuri / Meitei (mni)
- Marathi (mr)
- Nepali (ne)
- Odia (or)
- Punjabi (pa)
- Sanskrit (sa)
- Santali (sat)
- Sindhi (sd)
- Tamil (ta)
- Telugu (te)
- Urdu (ur)

Use BCP 47 tags where script/region variants are required. Preserve the user's choice across public pages, authentication, account sessions and navigation. A server-safe default must be used before client preference hydration to avoid language flicker.

## Bridge coverage

Localise the public homepage, navigation, registration/login, submission forms and validation, creator/studio/buyer journeys, service requests and quotations, payment status, invoices/receipts, account settings, notifications, help and support. Preserve film, rights, QC, legal and publication states exactly; localisation must not alter business rules or approval gates.

## Delivery rules

1. Keep translation messages in typed locale catalogues; no scattered inline language conditionals.
2. Keep canonical IDs, API payloads, database values, payment amounts, legal records and audit events language-neutral.
3. Persist the selected locale in a stable preference and restore it across navigation and sign-in. Do not place private profile data in local storage.
4. Add accessible language names, keyboard operation, screen-reader labels and RTL layout support for Urdu and Sindhi where applicable.
5. Never silently show a language as complete when a message falls back to English. Record missing-message coverage in CI.
6. Translation must be reviewed by qualified native-language reviewers, especially legal, financial, rights and payment copy.
7. Do not use machine translation as final legal/payment copy without human review.
8. No Production rollout until CI, security, accessibility, authenticated Preview, and critical journey checks pass.

## Staged release

Phase 0: architecture, locale registry, fallback policy, message coverage tests and language selector shell.

Phase 1: English plus the first reviewed language packs selected from launch-market needs. Candidate priority for the Kerala launch is Malayalam and Hindi; this is a proposed sequence, not a claim that those packs are already translated.

Phase 2: remaining languages delivered in reviewed batches until all 22 are complete.

The selector must expose only fully reviewed languages as selectable. The registry may list all 22 as planned, but incomplete languages must be marked unavailable/coming later rather than implying full translation.

## Product separation

This work belongs only to Crayons Bridge in this repository. Do not change Crayons Loop, its repository, hosting, database, brand or production configuration.
