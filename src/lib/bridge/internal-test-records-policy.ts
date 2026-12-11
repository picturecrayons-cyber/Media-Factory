/**
 * SHARE locks prevent dependency rows being inserted or changed between the
 * archive dependency scan and commit. Keep this allowlist aligned with
 * dependencyQueries in internal-test-records.ts.
 */
export const INTERNAL_TEST_RECORD_DEPENDENCY_TABLES = [
  "bridge_assets","bridge_asset_versions","bridge_production_assets","bridge_production_title_links",
  "bridge_rights_grants","bridge_legal_cases","bridge_legal_evidence_reviews","bridge_qc_cases",
  "bridge_payments","bridge_delivery_jobs","bridge_entitlements","bridge_loop_publications",
  "bridge_title_licenses","bridge_title_document_links","bridge_buyer_title_access","bridge_title_settlements",
  "bridge_title_investors","bridge_title_owner_submissions","bridge_title_submission_intake","bridge_title_license_destinations",
  "bridge_clearance","bridge_deals","bridge_desk_notes","bridge_desk_offers","bridge_destination_packages",
  "bridge_dit_ingest_sessions","bridge_financial_ledger","bridge_language_rights","bridge_license_packages",
  "bridge_outlet_deals","bridge_owner_submission_events","bridge_package_entitlements","bridge_production_schedule_events",
  "bridge_screener_requests","bridge_service_orders","bridge_service_quotes","bridge_service_settlement_rules",
  "bridge_story_concept_submissions","bridge_title_gate_certifications","bridge_title_seo","loop_media_migration_queue",
  "loop_titles","streamvista_legacy_links","streamvista_orders","bridge_title_merge_aliases","bridge_title_merge_audits",
  "bridge_creator_notifications","loop_title_embeddings","loop_tvod_orders","loop_user_tvod_entitlements",
  "loop_watch_progress","loop_watchlists",
] as const;

export async function lockInternalTestRecordDependencies(
  sql: { query: (text: string, params?: unknown[]) => Promise<unknown[]> },
  schema = "public",
): Promise<void> {
  if (!/^[a-z_][a-z0-9_]*$/i.test(schema)) throw new Error("Invalid dependency-lock schema");
  const tables = [...new Set(INTERNAL_TEST_RECORD_DEPENDENCY_TABLES)].sort();
  const qualified = tables.map((table) => schema + "." + table).join(", ");
  await sql.query("LOCK TABLE " + qualified + " IN SHARE MODE");
}
