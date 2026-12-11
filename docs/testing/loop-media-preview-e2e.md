# Loop media authenticated Preview E2E

This harness is an **HTTP verification client only**. It does not create, update, approve, publish, or delete database records or OCI objects. A separately provisioned synthetic fixture is required in the isolated Testing project before the positive test can pass.

## Required environment

- `BRIDGE_MEDIA_E2E_TARGET=staging`
- `BRIDGE_MEDIA_E2E_BASE_URL`: the Bridge PR Preview deployment URL (HTTPS `.vercel.app` only)
- `BRIDGE_MEDIA_E2E_SHARED_SECRET`: the Preview-only shared HMAC secret matching that Bridge Preview
- `BRIDGE_MEDIA_E2E_LOOP_TITLE_ID`: synthetic Loop title ID
- `BRIDGE_MEDIA_E2E_BRIDGE_TITLE_ID`: synthetic Bridge title ID
- `BRIDGE_MEDIA_E2E_WRONG_BRIDGE_TITLE_ID`: a different synthetic Bridge title ID with no publication binding
- `BRIDGE_MEDIA_E2E_TERRITORY`: the territory authorized by the synthetic publication
- `BRIDGE_MEDIA_E2E_WRONG_TERRITORY`: a two-letter territory not covered by that publication

Do not use real film IDs, Production URLs, Production secrets, real user identities, or real title records.

## Synthetic fixture prerequisites

Provision through a reviewed Testing-only fixture/migration process, not this HTTP script. It must include:
- A synthetic Bridge title and matching Loop projection.
- A VALID synthetic rights grant, accepted synthetic owner evidence, a synthetic approved licence and destination authorization, all with a short explicit test window.
- A synthetic approved Legal case referencing that exact grant and accepted evidence.
- A versioned destination package and manifest bound to the exact title, grant, licence, territory, language, TVOD model, window, asset-version IDs, checksums, byte sizes and QC case IDs.
- Synthetic PASSED QC records for the manifest poster and master asset versions.
- Release-gate certifications in the states required by the route.
- A test POSTER object in the dedicated Testing OCI bucket with matching MIME type, SHA-256, byte size, OCI verification metadata, and no holds.
- A separate unrelated synthetic title ID for the wrong-title denial test.

The fixture must not be a public catalogue record. Keep its test window short and ensure cleanup is performed only by a separate Testing-only teardown after evidence capture.

## Run

```sh
node scripts/loop-media-preview-e2e.mjs
```

The harness checks valid HMAC acceptance, OCI poster streaming, HTTP 206 byte-range streaming, invalid HMAC denial (401), wrong-title denial (403), territory mismatch denial (403), unsupported role rejection (400), and multi-range rejection (416).

A PASS proves the tested synthetic Preview request path only. It is not Production certification or authorization to publish any real title.

## Dependency reconciliation record

The PR #1173 feature branch includes the current PR #1158 Studio Operations head `75802e422b7c22b0ece2fdf048ffc8114d36ce28` as a merge parent. Reconciliation commit: `938ef96502ce190e2051dcc7109d38656d78fa1c`. This preserves the current Studio release-clearance panel and the title-specific Loop rights/commercial checks together. Re-run exact-head CI and authenticated Preview verification after this commit; this record does not certify playback or authorize a merge.
