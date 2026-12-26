# Bridge-to-Loop Home Editorial Metadata — implementation plan

## Architecture lock
Bridge remains the canonical authority for title intake, media assets, rights, licensing, QC, legal review, delivery and publication. Loop remains the public catalogue, home presentation, viewer account, subscription/rental and playback client.

## Existing capabilities confirmed in source
- Bridge owns the existing publish checklist: master, poster, synopsis/language/runtime, accepted licence, valid rights grant, legal approval, QC for current master/poster, OTT preparation, packaging, curation and delivery readiness.
- Bridge owns the existing Loop publication workflow.
- Loop obtains its public catalogue from the server-side canonical public catalogue API, which uses `public_loop_catalog()` and filters release-hold titles.
- Loop already has a Prime-style Home implementation: hero billboard/carousel, content rails, recently-added and derived language/genre shelves, featured flag, and a Bridge-facing admin Home Rails page.

## Read-only schema comparison
Production and Testing differ materially:
- Production `loop_titles` uses UUID IDs and legacy presentation columns such as `metadata`, `featured`, `poster_path`, `backdrop_path`, and `maturity_rating`.
- Testing `loop_titles` uses text IDs and columns such as `genres`, `release_year`, `age_rating`, `poster_url`, and `backdrop_url`.
- `bridge_loop_publications` IDs and several columns also differ between environments.

Therefore do not copy Production rows into Testing with a raw INSERT or assume a common schema. Use explicit environment-aware data contracts and keep the migration replay guard intact.

## Required implementation
1. Add a read-only title reconciliation report: Bridge titles ↔ Loop projection ↔ publication record ↔ current publication grant. Identify missing projection, missing/stale publication row, duplicate slug/title, test/internal records, expired/revoked grants and missing required display metadata.
2. Keep editorial metadata separate from rights/publication gates. Reuse existing columns where valid. Only add a dedicated editor config table if no suitable supported representation exists in both schema variants.
3. Add a Bridge server-only service with RBAC: authorised editorial staff may select featured titles, shelf type, label, sort order and active window. The service must validate each selected title is already public-eligible and published through current Bridge gates.
4. Do not expose internal fields, owners' private data, asset object keys, rights terms, legal evidence, reviewer notes or buyer information in Loop.
5. Loop retrieves the editorial configuration from a server endpoint. It intersects all selected IDs with the current Bridge-authorised public catalogue at response time; revoked/expired/unpublished titles are dropped fail-closed.
6. No fake Trending/Top 10 ranking. Those labels require validated view/engagement metrics and abuse-resistant aggregation. Until then use factual names such as Recently Added or Genre Collection.
7. Build tests for duplicates, stale IDs, revoked grants, expired windows, unsupported territory/language, empty shelves, small catalogues, title merges, TEST records and schema differences.
8. Verify with separate Preview deployments for both apps and the isolated Testing project. No Production migration, secrets, publication, rights, object storage or deployment changes.

## Current owner-approved boundary
Implement and verify in Testing/Preview only. Do not merge or promote to Production. Production remains HOLD / NOT CERTIFIED.
