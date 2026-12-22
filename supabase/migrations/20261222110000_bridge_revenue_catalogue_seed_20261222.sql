-- Canonical sellable-service catalogue seed for Crayons Bridge.
-- This adds catalogue definitions only. It deliberately creates NO rates,
-- taxes, orders, invoices, payments or service-availability approvals.
-- Finance must add verified cost-backed rate versions before any service is payable.
-- Operational availability remains UNVERIFIED via the existing default.

insert into public.bridge_service_catalog
  (code, category, name, description, why, classification, pricing_method, unit_label, customer_visible, active)
values
  ('PRIORITY_ADMIN_UPDATE', 'PREPARE', 'Priority administrative handling', 'A scoped administrative status update with a recorded response.', 'Does not change or bypass independent QC, Legal, ownership, rights or publication decisions.', 'BILLABLE', 'PER_TRANSACTION', 'request', true, true),
  ('MEDIA_INGEST', 'PREPARE', 'Media ingest and checksum verification', 'Per-title or per-GB ingest, manifest and checksum verification.', 'Ensures supplied media is inventoried and integrity-checked.', 'BILLABLE', 'PER_GB', 'GB', true, true),
  ('METADATA_PREPARATION', 'PREPARE', 'Metadata preparation', 'Title metadata preparation and normalization.', 'Prepares accurate title information for authorized catalogue and delivery workflows.', 'BILLABLE', 'FIXED', 'title', true, true),
  ('PREP_ARTWORK', 'PREPARE', 'Poster and artwork preparation', 'Poster, artwork and thumbnail preparation per asset/version.', 'Prepares supplied artwork for approved catalogue and delivery use.', 'BILLABLE', 'PER_ASSET', 'asset', true, true),
  ('DIT_INGEST_DAY', 'PREPARE', 'DIT Agent on-set ingest', 'On-set DIT crew and ingest service per shoot day.', 'Records camera-card manifests and independent copy verification.', 'BILLABLE', 'FIXED', 'shoot day', true, true),
  ('MASTER_VIDEO', 'MASTER', 'Video mastering', 'Video master preparation per deliverable.', 'Prepares the video master to the agreed technical specification.', 'BILLABLE', 'FIXED', 'master', true, true),
  ('MASTER_AUDIO', 'MASTER', 'Audio mastering', 'Audio master preparation per deliverable.', 'Prepares the audio master to the agreed technical specification.', 'BILLABLE', 'FIXED', 'master', true, true),
  ('MASTER_TRANSCODE', 'MASTER', 'Transcoding', 'Media transcoding by processing hour or agreed workload.', 'Creates destination-compatible media renditions.', 'BILLABLE', 'PER_HOUR', 'processing hour', true, true),
  ('QC_TECHNICAL', 'QC', 'Technical QC report', 'Technical QC assessment and report per master/destination.', 'Reports technical findings; payment never guarantees a pass or overrides independent acceptance.', 'BILLABLE', 'FIXED', 'master', true, true),
  ('QC_RECHECK', 'QC', 'Technical re-QC', 'Re-check after corrections per revision.', 'Validates corrected deliverables without changing independent approval authority.', 'BILLABLE', 'PER_REVISION', 'revision', true, true),
  ('PKG_OTT', 'PACKAGE', 'OTT / IMF packaging', 'OTT or IMF packaging per destination specification.', 'Creates a package for the named authorized destination.', 'BILLABLE', 'PER_DESTINATION', 'destination', true, true),
  ('PKG_APP', 'PACKAGE', 'App packaging', 'App-specific package preparation per destination.', 'Creates an app-specific package for the named authorized destination.', 'BILLABLE', 'PER_DESTINATION', 'destination', true, true),
  ('PKG_STORE', 'PACKAGE', 'Store / marketplace packaging', 'Store package preparation per destination.', 'Creates a store-ready package for the named authorized destination.', 'BILLABLE', 'PER_DESTINATION', 'destination', true, true),
  ('DELIVERY_OTT', 'DELIVER', 'OTT delivery', 'Authorized OTT delivery per destination.', 'Delivery starts only after title, rights, QC and authorization gates pass.', 'BILLABLE', 'PER_DESTINATION', 'destination', true, true),
  ('DELIVERY_APP', 'DELIVER', 'App delivery', 'Authorized app delivery per destination.', 'Delivery starts only after title, rights, QC and authorization gates pass.', 'BILLABLE', 'PER_DESTINATION', 'destination', true, true),
  ('DELIVERY_BUYER', 'DELIVER', 'Buyer delivery', 'Secure buyer delivery per authorized destination.', 'Delivery is scoped to the executed licensing agreement.', 'BILLABLE', 'PER_DESTINATION', 'destination', true, true),
  ('DELIVERY_BROADCAST', 'DELIVER', 'Broadcaster delivery', 'Broadcaster delivery per authorized destination.', 'Delivery starts only after title, rights, QC and authorization gates pass.', 'BILLABLE', 'PER_DESTINATION', 'destination', true, true),
  ('DELIVERY_THEATRICAL', 'DELIVER', 'Digital theatrical delivery', 'Digital/theatrical delivery per authorized destination.', 'Delivery starts only after title, rights, QC and authorization gates pass.', 'BILLABLE', 'PER_DESTINATION', 'destination', true, true),
  ('DELIVERY_STORE', 'DELIVER', 'Store delivery', 'Store or marketplace delivery per authorized destination.', 'Delivery starts only after title, rights, QC and authorization gates pass.', 'BILLABLE', 'PER_DESTINATION', 'destination', true, true),
  ('LOC_SUBTITLE_TRANSLATION', 'LOCALIZE', 'Subtitle translation and timing', 'Translation and timing per finished minute and language.', 'Scope varies by source language, target language and quality requirements.', 'BILLABLE', 'PER_FINISHED_MINUTE', 'finished minute / language', true, true),
  ('LOC_SUBTITLE_QC', 'LOCALIZE', 'Subtitle localization QC', 'Subtitle timing and language QC per finished minute/language.', 'Checks subtitle quality; does not substitute for title/legal approval.', 'BILLABLE', 'PER_FINISHED_MINUTE', 'finished minute / language', true, true),
  ('LOC_DUBBING', 'LOCALIZE', 'Dubbing coordination', 'Dubbing production and coordination per finished minute/language.', 'Scope and cast/recording requirements are confirmed in the quote.', 'BILLABLE', 'CUSTOM_QUOTE', 'finished minute / language', true, true),
  ('POST_PRODUCTION_PROJECT', 'MASTER', 'Post-production project', 'Milestone-based post-production work scoped per project.', 'A project quotation is required before any work is scheduled.', 'BILLABLE', 'CUSTOM_QUOTE', 'project', true, true),
  ('ARCHIVE_PRIMARY', 'ARCHIVE', 'Primary vault storage', 'Primary media storage billed by GB-month and retention period.', 'Capacity, retention and retrieval are priced using measured usage.', 'BILLABLE', 'PER_MONTH', 'GB-month', true, true),
  ('ARCHIVE_RECOVERY', 'ARCHIVE', 'Recovery vault copy', 'Independent recovery-copy storage billed by GB-month.', 'A recovery copy is priced separately from the primary copy.', 'BILLABLE', 'PER_MONTH', 'GB-month', true, true),
  ('ARCHIVE_TRANSFER', 'ARCHIVE', 'Media transfer and egress', 'Data transfer and egress where contractually billable.', 'Transfer and retrieval costs are shown separately from storage.', 'PASS_THROUGH', 'PER_GB', 'GB', true, true),
  ('STORAGE_RETRIEVAL', 'ARCHIVE', 'Archive retrieval', 'Controlled retrieval or restore of retained media.', 'Retrieval scope and provider cost are confirmed before a quote.', 'BILLABLE', 'PER_GB', 'GB', true, true),
  ('RIGHTS_DOC_ADMIN', 'RIGHTS', 'Rights document administration', 'Administrative document collection, indexing and case coordination.', 'This is not legal advice, rights verification, approval or a legal decision.', 'BILLABLE', 'CUSTOM_QUOTE', 'case', true, true),
  ('FEATURED_LISTING', 'PACKAGE', 'Featured listing placement', 'Promotional placement for titles already cleared for the relevant publication surface.', 'A paid placement never grants rights, QC clearance or publication approval.', 'BILLABLE', 'PER_MONTH', 'month', true, true),
  ('OTT_IMF_PACKAGE', 'PACKAGE', 'IMF mastering and packaging', 'IMF-specific mastering/package work per destination.', 'Specification and acceptance requirements are confirmed in the quote.', 'BILLABLE', 'PER_DESTINATION', 'destination', true, true)
on conflict (code) do nothing;

comment on table public.bridge_service_catalog is
  'Canonical customer-facing service catalogue. Rates, availability and independent review decisions are controlled separately.';
