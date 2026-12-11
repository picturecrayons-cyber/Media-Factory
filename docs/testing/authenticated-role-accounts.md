# Bridge Testing — Dedicated Authenticated Role Accounts

This is a **Testing-only** account readiness gate. It does not create users, change profiles, grant permissions, or write to either Supabase project.

## Required isolated identities

Provide eleven different, confirmed Supabase Auth accounts. Each email must map to exactly one role below; do not reuse the Super Admin identity for another role.

| Test identity | Bridge profile | Required membership |
|---|---|---|
| creator | `independent_creator`, no internal role | none |
| studio_owner | `studio`, no internal role | active `owner` |
| studio_admin | `studio`, no internal role | active `admin` |
| producer | `studio`, no internal role | active `producer` |
| dit | `studio`, no internal role | active `dit` |
| buyer | `buyer`, no internal role | none |
| admin | `platform_admin` / `admin` | none |
| legal_reviewer | `platform_admin` / `legal_reviewer` | none |
| qc_reviewer | `platform_admin` / `qc_reviewer` | none |
| finance | `platform_admin` / `finance` | none |
| super_admin | `independent_creator` / `super_admin` | none |

The role identities must be dedicated to Testing. The Super Admin, Legal Reviewer, or Studio identities currently present in Testing are not automatically reused as other test roles. The test runner checks unique Auth IDs and the expected profile and membership records.

## Run

Set these variables in a trusted local/CI secret store; never commit them:

- `BRIDGE_DATABASE_TARGET=staging`
- `SUPABASE_URL=https://jbymleftneggcgutlcqu.supabase.co`
- `DATABASE_URL` — Testing-only Postgres URL for project `jbymleftneggcgutlcqu`
- `BRIDGE_STAGING_ROLE_EMAILS_JSON` — JSON object with exactly these keys: `creator`, `studio_owner`, `studio_admin`, `producer`, `dit`, `buyer`, `admin`, `legal_reviewer`, `qc_reviewer`, `finance`, `super_admin`. Each value is that role's unique confirmed Testing email.

Run:

```sh
node scripts/staging-authenticated-role-readiness.mjs
```

The script is read-only. It verifies the exact Testing project URL and database host before querying. It never prints email addresses, tokens, passwords, or connection strings.

## Current known gap

The latest Testing DB inspection found six Bridge profiles and seven Auth users. Existing profile coverage included Studio, Buyer, Admin, Legal Reviewer and Super Admin, but did not include QC Reviewer. No active Producer or DIT membership was found. This gate will remain BLOCKED until dedicated confirmed test identities and memberships exist.

## Security and release rules

- Do not use Production credentials, profiles, or memberships.
- Do not assign an internal role from client-controlled metadata.
- Internal roles remain invitation/provisioning-only in the application.
- Studio Producer and DIT are organization memberships, not internal reviewer roles.
- Do not grant QC or Legal reviewer rights to the same person.
- Run each browser role in a separate authenticated browser context/session.
- A passing identity preflight is not a substitute for authenticated UI/API E2E, cross-organization denial, reviewer assignment, or playback tests.
- No film rights, QC decisions, legal approvals, publication records, or Production state may be changed by this test setup.
