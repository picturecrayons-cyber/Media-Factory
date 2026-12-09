import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { bridgeEnv } from "./env";
import { verifyObject, inspectObjectSha256 } from "./oci-object-storage.server";
import { writeAudit } from "./audit";

// Exact Production title IDs from the approved 9 December 2026 cleanup audit.
// This allowlist deliberately avoids fuzzy name/slug matching.
export const INTERNAL_TEST_TITLE_IDS = [
  "bridge-oci-e2e-7be3ab166df28709",
  "6780261a11a08d91eff591d3e45a9e7b",
  "518bf0368deafaae8c480e637a0753ff",
  "d8c1d183d047835e96ebdc5b3df35613",
  "ef7beeb5944445286c73294a0f3edfed",
  "a673f4f59841d7fdb1f2c9b373a7ba91",
  "4b6fa1e61c4268dcea5ea0865295088b",
  "43d183d2da9e0c673df9c85d2db11d46",
  "7f6265b66013abe582dc5e16aabe7b15",
  "e9e400c8263f30d01fadb975aa8df38b",
] as const;

const PRODUCTION_OCI_REGION = "ap-mumbai-1";
const PRODUCTION_OCI_BUCKET = "bucket-20260526-1544";
const MAX_SHA256_BYTES_PER_ASSET = 25 * 1024 * 1024;
const DEFAULT_BATCH_SIZE = 2;

type InternalTestRow = {
  id: string;
  name: string;
  slug: string;
  status: string;
  merged_into_title_id: string | null;
  merged_child_count: number | string;
  archived_at: string | Date | null;
  archive_reason: string | null;
  created_at: string | Date;
  updated_at: string | Date;
  asset_count: number | string;
  asset_key_count: number | string;
  asset_verified_count: number | string;
  asset_hash_count: number | string;
  asset_size_count: number | string;
  asset_version_count: number | string;
  rights_grant_count: number | string;
  legal_case_count: number | string;
  legal_evidence_count: number | string;
  qc_case_count: number | string;
  payment_count: number | string;
  entitlement_count: number | string;
  delivery_count: number | string;
  loop_publication_count: number | string;
  loop_title_count: number | string;
  story_submission_count: number | string;
  submission_intake_count: number | string;
  title_event_count: number | string;
  audit_event_count: number | string;
  document_link_count: number | string;
  desk_note_count: number | string;
  owner_submission_count: number | string;
  owner_submission_event_count: number | string;
  title_gate_count: number | string;
  title_license_count: number | string;
  destination_package_count: number | string;
  service_order_count: number | string;
  service_quote_count: number | string;
  financial_ledger_count: number | string;
  legacy_link_count: number | string;
  streamvista_order_count: number | string;
  buyer_access_count: number | string;
  deal_count: number | string;
  ingest_session_count: number | string;
  language_rights_count: number | string;
  license_package_count: number | string;
  package_entitlement_count: number | string;
  production_asset_count: number | string;
  production_schedule_count: number | string;
  production_title_link_count: number | string;
  screener_request_count: number | string;
  service_settlement_rule_count: number | string;
  title_archive_event_count: number | string;
  title_investor_count: number | string;
  title_license_destination_count: number | string;
  title_settlement_count: number | string;
  merge_alias_retiring_count: number | string;
  merge_alias_canonical_count: number | string;
  merge_audit_retiring_count: number | string;
  merge_audit_canonical_count: number | string;
  desk_offer_count: number | string;
  outlet_deal_count: number | string;
  clearance_count: number | string;
  title_seo_count: number | string;
  notification_count: number | string;
  loop_migration_count: number | string;
  order_count: number | string;
  user_entitlement_count: number | string;
  legacy_creator_notification_count: number | string;
};

function count(value: number | string | null | undefined) {
  return Number(value ?? 0);
}

function iso(value: string | Date | null | undefined) {
  if (value == null) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

async function requireSuperAdmin(userId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (actor.internalRole !== "super_admin") {
    throw new Error("Super Admin access required");
  }
  return actor;
}

const LIST_TEST_RECORDS_SQL = [
  "SELECT t.id, t.name, t.slug, t.status, t.merged_into_title_id,",
  "       t.archived_at, t.archive_reason, t.created_at, t.updated_at,",
  "       (SELECT count(*) FROM bridge_titles child WHERE child.merged_into_title_id = t.id)::int AS merged_child_count,",
  "       (SELECT count(*) FROM bridge_assets a WHERE a.title_id = t.id)::int AS asset_count,",
  "       (SELECT count(*) FROM bridge_assets a WHERE a.title_id = t.id AND nullif(btrim(a.s3_key), '') IS NOT NULL)::int AS asset_key_count,",
  "       (SELECT count(*) FROM bridge_assets a WHERE a.title_id = t.id AND a.storage_verified_at IS NOT NULL)::int AS asset_verified_count,",
  "       (SELECT count(*) FROM bridge_assets a WHERE a.title_id = t.id AND a.checksum_sha256 IS NOT NULL)::int AS asset_hash_count,",
  "       (SELECT count(*) FROM bridge_assets a WHERE a.title_id = t.id AND a.byte_size IS NOT NULL)::int AS asset_size_count,",
  "       (SELECT count(*) FROM bridge_asset_versions a WHERE a.title_id = t.id)::int AS asset_version_count,",
  "       (SELECT count(*) FROM bridge_rights_grants r WHERE r.title_id = t.id)::int AS rights_grant_count,",
  "       (SELECT count(*) FROM bridge_legal_cases l WHERE l.title_id = t.id)::int AS legal_case_count,",
  "       (SELECT count(*) FROM bridge_legal_evidence_reviews l WHERE l.title_id = t.id)::int AS legal_evidence_count,",
  "       (SELECT count(*) FROM bridge_qc_cases q WHERE q.title_id = t.id)::int AS qc_case_count,",
  "       (SELECT count(*) FROM bridge_payments p WHERE p.title_id = t.id)::int AS payment_count,",
  "       (SELECT count(*) FROM bridge_entitlements e WHERE e.title_id = t.id)::int AS entitlement_count,",
  "       (SELECT count(*) FROM bridge_delivery_jobs d WHERE d.title_id = t.id)::int AS delivery_count,",
  "       (SELECT count(*) FROM bridge_loop_publications p WHERE p.bridge_title_id = t.id)::int AS loop_publication_count,",
  "       (SELECT count(*) FROM loop_titles l WHERE l.bridge_title_id = t.id)::int AS loop_title_count,",
  "       (SELECT count(*) FROM bridge_story_concept_submissions s WHERE s.title_id = t.id)::int AS story_submission_count,",
  "       (SELECT count(*) FROM bridge_title_submission_intake s WHERE s.title_id = t.id)::int AS submission_intake_count,",
  "       (SELECT count(*) FROM bridge_title_events e WHERE e.title_id = t.id)::int AS title_event_count,",
  "       (SELECT count(*) FROM bridge_audit_logs a WHERE a.entity_id = t.id)::int AS audit_event_count,",
  "       (SELECT count(*) FROM bridge_title_document_links d WHERE d.title_id = t.id)::int AS document_link_count,",
  "       (SELECT count(*) FROM bridge_desk_notes d WHERE d.title_id = t.id)::int AS desk_note_count,",
  "       (SELECT count(*) FROM bridge_title_owner_submissions s WHERE s.title_id = t.id)::int AS owner_submission_count,",
  "       (SELECT count(*) FROM bridge_owner_submission_events s WHERE s.title_id = t.id)::int AS owner_submission_event_count,",
  "       (SELECT count(*) FROM bridge_title_gate_certifications g WHERE g.title_id = t.id)::int AS title_gate_count,",
  "       (SELECT count(*) FROM bridge_title_licenses l WHERE l.title_id = t.id)::int AS title_license_count,",
  "       (SELECT count(*) FROM bridge_destination_packages d WHERE d.title_id = t.id)::int AS destination_package_count,",
  "       (SELECT count(*) FROM bridge_service_orders s WHERE s.title_id = t.id)::int AS service_order_count,",
  "       (SELECT count(*) FROM bridge_service_quotes s WHERE s.title_id = t.id)::int AS service_quote_count,",
  "       (SELECT count(*) FROM bridge_financial_ledger f WHERE f.title_id = t.id)::int AS financial_ledger_count,",
  "       (SELECT count(*) FROM streamvista_legacy_links s WHERE s.bridge_title_id = t.id)::int AS legacy_link_count,",
  "       (SELECT count(*) FROM streamvista_orders s WHERE s.bridge_title_id = t.id)::int AS streamvista_order_count,",
  "       (SELECT count(*) FROM bridge_buyer_title_access x WHERE x.title_id = t.id)::int AS buyer_access_count,",
  "       (SELECT count(*) FROM bridge_deals x WHERE x.title_id = t.id)::int AS deal_count,",
  "       (SELECT count(*) FROM bridge_dit_ingest_sessions x WHERE x.title_id = t.id)::int AS ingest_session_count,",
  "       (SELECT count(*) FROM bridge_language_rights x WHERE x.title_id = t.id)::int AS language_rights_count,",
  "       (SELECT count(*) FROM bridge_license_packages x WHERE x.title_id = t.id)::int AS license_package_count,",
  "       (SELECT count(*) FROM bridge_package_entitlements x WHERE x.title_id = t.id)::int AS package_entitlement_count,",
  "       (SELECT count(*) FROM bridge_production_assets x WHERE x.title_id = t.id)::int AS production_asset_count,",
  "       (SELECT count(*) FROM bridge_production_schedule_events x WHERE x.title_id = t.id)::int AS production_schedule_count,",
  "       (SELECT count(*) FROM bridge_production_title_links x WHERE x.title_id = t.id)::int AS production_title_link_count,",
  "       (SELECT count(*) FROM bridge_screener_requests x WHERE x.title_id = t.id)::int AS screener_request_count,",
  "       (SELECT count(*) FROM bridge_service_settlement_rules x WHERE x.title_id = t.id)::int AS service_settlement_rule_count,",
  "       (SELECT count(*) FROM bridge_title_archive_events x WHERE x.title_id = t.id)::int AS title_archive_event_count,",
  "       (SELECT count(*) FROM bridge_title_investors x WHERE x.title_id = t.id)::int AS title_investor_count,",
  "       (SELECT count(*) FROM bridge_title_license_destinations x WHERE x.title_id = t.id)::int AS title_license_destination_count,",
  "       (SELECT count(*) FROM bridge_title_settlements x WHERE x.title_id = t.id)::int AS title_settlement_count,",
  "       (SELECT count(*) FROM bridge_title_merge_aliases x WHERE x.retiring_title_id = t.id)::int AS merge_alias_retiring_count,",
  "       (SELECT count(*) FROM bridge_title_merge_aliases x WHERE x.canonical_title_id = t.id)::int AS merge_alias_canonical_count,",
  "       (SELECT count(*) FROM bridge_title_merge_audits x WHERE x.retiring_title_id = t.id)::int AS merge_audit_retiring_count,",
  "       (SELECT count(*) FROM bridge_title_merge_audits x WHERE x.canonical_title_id = t.id)::int AS merge_audit_canonical_count,",
  "       (SELECT count(*) FROM bridge_desk_offers x WHERE x.title_id = t.id)::int AS desk_offer_count,",
  "       (SELECT count(*) FROM bridge_outlet_deals x WHERE x.title_id = t.id)::int AS outlet_deal_count,",
  "       (SELECT count(*) FROM bridge_clearance x WHERE x.title_id = t.id)::int AS clearance_count,",
  "       (SELECT count(*) FROM bridge_title_seo x WHERE x.title_id = t.id)::int AS title_seo_count,",
  "       (SELECT count(*) FROM bridge_notifications x WHERE x.source_id = t.id)::int AS notification_count,",
  "       (SELECT count(*) FROM loop_media_migration_queue x WHERE x.title_id = t.id)::int AS loop_migration_count,",
  "       (SELECT count(*) FROM orders x WHERE x.title_slug = t.slug)::int AS order_count,",
  "       (SELECT count(*) FROM user_entitlements x WHERE x.title_slug = t.slug)::int AS user_entitlement_count,",
  "       (SELECT count(*) FROM bridge_creator_notifications x WHERE CASE WHEN t.legacy_id ~ '^[0-9]{1,9}$' THEN t.legacy_id::int END = ANY(x.title_ids))::int AS legacy_creator_notification_count",
  "FROM bridge_titles t",
  "WHERE t.id = ANY($1::text[])",
  "ORDER BY lower(t.name), t.name, t.id",
].join("\n");

function shapeTestRecord(row: InternalTestRow) {
  const dependencies = {
    assets: count(row.asset_count),
    assetVersions: count(row.asset_version_count),
    rightsGrants: count(row.rights_grant_count),
    legalCases: count(row.legal_case_count),
    legalEvidenceReviews: count(row.legal_evidence_count),
    qcCases: count(row.qc_case_count),
    payments: count(row.payment_count),
    entitlements: count(row.entitlement_count),
    deliveries: count(row.delivery_count),
    loopPublications: count(row.loop_publication_count),
    loopTitles: count(row.loop_title_count),
    storyConceptSubmissions: count(row.story_submission_count),
    submissionIntake: count(row.submission_intake_count),
    titleEvents: count(row.title_event_count),
    auditEvents: count(row.audit_event_count),
    documentLinks: count(row.document_link_count),
    deskNotes: count(row.desk_note_count),
    ownerSubmissions: count(row.owner_submission_count),
    ownerSubmissionEvents: count(row.owner_submission_event_count),
    titleGateCertifications: count(row.title_gate_count),
    licenses: count(row.title_license_count),
    destinationPackages: count(row.destination_package_count),
    serviceOrders: count(row.service_order_count),
    serviceQuotes: count(row.service_quote_count),
    financialLedgerRows: count(row.financial_ledger_count),
    legacyLinks: count(row.legacy_link_count),
    streamVistaOrders: count(row.streamvista_order_count),
    buyerTitleAccess: count(row.buyer_access_count),
    deals: count(row.deal_count),
    ingestSessions: count(row.ingest_session_count),
    languageRights: count(row.language_rights_count),
    licensePackages: count(row.license_package_count),
    packageEntitlements: count(row.package_entitlement_count),
    productionAssets: count(row.production_asset_count),
    productionScheduleEvents: count(row.production_schedule_count),
    productionTitleLinks: count(row.production_title_link_count),
    screenerRequests: count(row.screener_request_count),
    serviceSettlementRules: count(row.service_settlement_rule_count),
    titleArchiveEvents: count(row.title_archive_event_count),
    titleInvestors: count(row.title_investor_count),
    titleLicenseDestinations: count(row.title_license_destination_count),
    titleSettlements: count(row.title_settlement_count),
    mergedChildren: count(row.merged_child_count),
    mergeAliasesRetiring: count(row.merge_alias_retiring_count),
    mergeAliasesCanonical: count(row.merge_alias_canonical_count),
    mergeAuditsRetiring: count(row.merge_audit_retiring_count),
    mergeAuditsCanonical: count(row.merge_audit_canonical_count),
    deskOffers: count(row.desk_offer_count),
    outletDeals: count(row.outlet_deal_count),
    clearanceRecords: count(row.clearance_count),
    titleSeoRecords: count(row.title_seo_count),
    notificationRefs: count(row.notification_count),
    loopMigrationQueue: count(row.loop_migration_count),
    legacyOrdersBySlug: count(row.order_count),
    legacyEntitlementsBySlug: count(row.user_entitlement_count),
    legacyCreatorNotifications: count(row.legacy_creator_notification_count),
  };
  const blockers = Object.entries(dependencies)
    .filter(([, value]) => value > 0)
    .map(([name, value]) => name + ": " + value);
  if (row.status !== "DRAFT") blockers.push("lifecycle status: " + row.status);
  if (row.merged_into_title_id) blockers.push("merged title reference exists");
  if (row.archived_at) blockers.push("already archived");
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    status: row.status,
    mergedIntoTitleId: row.merged_into_title_id,
    archivedAt: iso(row.archived_at),
    archiveReason: row.archive_reason,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    assetCount: count(row.asset_count),
    assetKeyCount: count(row.asset_key_count),
    assetVerifiedCount: count(row.asset_verified_count),
    assetHashCount: count(row.asset_hash_count),
    assetSizeCount: count(row.asset_size_count),
    dependencies,
    archiveEligible: blockers.length === 0,
    archiveBlockers: blockers,
  };
}

export const listInternalTestRecords = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await requireSuperAdmin(context.userId);
    const sql = await getSql();
    const rows = await sql.query<InternalTestRow>(LIST_TEST_RECORDS_SQL, [[...INTERNAL_TEST_TITLE_IDS]]);
    const records = rows.map(shapeTestRecord);
    return {
      records,
      summary: {
        recordCount: records.length,
        expectedRecordCount: INTERNAL_TEST_TITLE_IDS.length,
        missingRecordIds: INTERNAL_TEST_TITLE_IDS.filter((id) => !records.some((record) => record.id === id)),
        assetCount: records.reduce((sum, row) => sum + row.assetCount, 0),
        archiveEligibleCount: records.filter((row) => row.archiveEligible).length,
        archivedCount: records.filter((row) => row.archivedAt !== null).length,
      },
    };
  });

type InternalAssetRow = {
  id: string;
  title_id: string;
  title_name: string;
  kind: string;
  s3_key: string | null;
  content_type: string | null;
  byte_size: number | string | null;
  checksum_sha256: string | null;
  storage_provider: string | null;
  storage_bucket: string | null;
};

type InternalAssetResult = {
  assetId: string;
  titleId: string;
  titleName: string;
  kind: string;
  status: string;
  byteSize: number | null;
  expectedByteSize: number | null;
  contentType: string | null;
  checksumSha256: string | null;
  checksumBasis: string | null;
  etag: string | null;
  auditRecorded: boolean;
  detail?: string;
};

function safeObjectError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("(404)")) return "OCI_OBJECT_NOT_FOUND";
  if (message.includes("(401)") || message.includes("(403)")) return "OCI_ACCESS_DENIED";
  if (message.toLowerCase().includes("content type mismatch")) return "CONTENT_TYPE_MISMATCH";
  if (message.toLowerCase().includes("size mismatch")) return "BYTE_SIZE_MISMATCH";
  if (message.toLowerCase().includes("not fully configured")) return "OCI_CONFIGURATION_MISSING";
  return "OCI_VERIFICATION_ERROR";
}

async function recordAssetAudit(
  actorUserId: string,
  asset: InternalAssetRow,
  result: InternalAssetResult,
  bucket: string,
) {
  const action =
    result.status === "SHA256_MATCHED_EXISTING" || result.status === "SHA256_BASELINE_CAPTURED"
      ? "asset.oci_readonly_verified"
      : "asset.oci_readonly_verification_review";
  await writeAudit({
    actorUserId,
    action,
    entityType: "bridge_asset",
    entityId: asset.id,
    metadata: {
      titleId: asset.title_id,
      assetKind: asset.kind,
      provider: "OCI",
      bucket,
      status: result.status,
      verificationMethod: result.checksumSha256 ? "HEAD_GET_SHA256" : "HEAD_ONLY",
      byteSize: result.byteSize,
      expectedByteSize: result.expectedByteSize,
      contentType: result.contentType,
      checksumSha256: result.checksumSha256,
      checksumBasis: result.checksumBasis,
      etag: result.etag,
      objectKeyExposed: false,
      assetRowUpdated: false,
      titleRightsLegalPublicationChanged: false,
    },
  });
}

const ASSET_BATCH_SQL = [
  "SELECT a.id, a.title_id, t.name AS title_name, a.kind, a.s3_key,",
  "       a.content_type, a.byte_size, a.checksum_sha256,",
  "       a.storage_provider, a.storage_bucket",
  "FROM bridge_assets a",
  "JOIN bridge_titles t ON t.id = a.title_id",
  "WHERE t.id = ANY($1::text[])",
  "ORDER BY lower(t.name), t.name, a.created_at, a.id",
  "OFFSET $2 LIMIT $3",
].join("\n");

async function verifyOneAsset(
  actorUserId: string,
  asset: InternalAssetRow,
  bucket: string,
): Promise<InternalAssetResult> {
  const expectedByteSize = asset.byte_size == null ? null : count(asset.byte_size);
  const base = {
    assetId: asset.id,
    titleId: asset.title_id,
    titleName: asset.title_name,
    kind: asset.kind,
    expectedByteSize,
  };
  let result: InternalAssetResult;
  try {
    if (!asset.s3_key || !asset.s3_key.trim()) {
      result = { ...base, status: "MISSING_OBJECT_KEY", byteSize: null, contentType: asset.content_type, checksumSha256: null, checksumBasis: null, etag: null, auditRecorded: false };
    } else if (asset.storage_provider && asset.storage_provider !== "OCI") {
      result = { ...base, status: "UNEXPECTED_STORAGE_PROVIDER", byteSize: null, contentType: asset.content_type, checksumSha256: null, checksumBasis: null, etag: null, auditRecorded: false };
    } else if (asset.storage_bucket && asset.storage_bucket !== bucket) {
      result = { ...base, status: "UNEXPECTED_STORAGE_BUCKET", byteSize: null, contentType: asset.content_type, checksumSha256: null, checksumBasis: null, etag: null, auditRecorded: false };
    } else {
      const head = await verifyObject(asset.s3_key, asset.content_type, bucket);
      if (expectedByteSize !== null && expectedByteSize !== head.byteSize) {
        result = {
          ...base,
          status: "BYTE_SIZE_MISMATCH",
          byteSize: head.byteSize,
          contentType: head.contentType,
          checksumSha256: null,
          checksumBasis: null,
          etag: head.etag,
          auditRecorded: false,
          detail: "Stored Bridge byte size differs from OCI HEAD metadata.",
        };
      } else if (head.byteSize > MAX_SHA256_BYTES_PER_ASSET) {
        result = {
          ...base,
          status: "OBJECT_PRESENT_SHA256_DEFERRED_SIZE_LIMIT",
          byteSize: head.byteSize,
          contentType: head.contentType,
          checksumSha256: null,
          checksumBasis: null,
          etag: head.etag,
          auditRecorded: false,
          detail: "OCI HEAD succeeded; full-object hashing was skipped because the object exceeds the 25 MiB per-object streaming limit.",
        };
      } else {
        const inspected = await inspectObjectSha256(
          asset.s3_key,
          head.byteSize,
          asset.content_type,
          bucket,
          MAX_SHA256_BYTES_PER_ASSET,
        );
        if (inspected.status === "SIZE_LIMIT") {
          result = {
            ...base,
            status: "OBJECT_PRESENT_SHA256_DEFERRED_SIZE_LIMIT",
            byteSize: inspected.byteSize,
            contentType: inspected.contentType,
            checksumSha256: null,
            checksumBasis: null,
            etag: inspected.etag ?? head.etag,
            auditRecorded: false,
            detail: "OCI HEAD succeeded; full-object hashing exceeded the 25 MiB streaming limit.",
          };
        } else if (asset.checksum_sha256 && asset.checksum_sha256.toLowerCase() !== inspected.sha256.toLowerCase()) {
          result = {
            ...base,
            status: "CHECKSUM_MISMATCH",
            byteSize: inspected.byteSize,
            contentType: inspected.contentType,
            checksumSha256: inspected.sha256,
            checksumBasis: "Compared with an existing Bridge checksum.",
            etag: inspected.etag ?? head.etag,
            auditRecorded: false,
            detail: "Computed OCI SHA-256 does not match the stored Bridge checksum.",
          };
        } else {
          result = {
            ...base,
            status: asset.checksum_sha256 ? "SHA256_MATCHED_EXISTING" : "SHA256_BASELINE_CAPTURED",
            byteSize: inspected.byteSize,
            contentType: inspected.contentType,
            checksumSha256: inspected.sha256,
            checksumBasis: asset.checksum_sha256
              ? "Matched a previously stored checksum."
              : "New read-only fingerprint; no prior expected checksum was present to compare.",
            etag: inspected.etag ?? head.etag,
            auditRecorded: false,
          };
        }
      }
    }
  } catch (error) {
    result = {
      ...base,
      status: safeObjectError(error),
      byteSize: null,
      contentType: asset.content_type,
      checksumSha256: null,
      checksumBasis: null,
      etag: null,
      auditRecorded: false,
      detail: "OCI verification did not complete. No asset metadata was changed.",
    };
  }

  try {
    await recordAssetAudit(actorUserId, asset, result, bucket);
    result.auditRecorded = true;
  } catch {
    result.status = "AUDIT_LEDGER_WRITE_FAILED";
    result.auditRecorded = false;
    result.detail = "OCI result was obtained, but the audit ledger write failed. No asset metadata was changed.";
  }
  return result;
}

const verifyInput = z.object({
  offset: z.number().int().min(0).max(1000).default(0),
  limit: z.number().int().min(1).max(DEFAULT_BATCH_SIZE).default(DEFAULT_BATCH_SIZE),
});

export const verifyInternalTestAssets = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(verifyInput)
  .handler(async ({ context, data }) => {
    const actor = await requireSuperAdmin(context.userId);
    const region = bridgeEnv.ociRegion();
    const bucket = bridgeEnv.ociBucket();
    if (region !== PRODUCTION_OCI_REGION || bucket !== PRODUCTION_OCI_BUCKET) {
      throw new Error("OCI verification blocked: configured target is not the approved Crayons Bridge Production bucket.");
    }
    const sql = await getSql();
    const rows = await sql.query<InternalAssetRow>(ASSET_BATCH_SQL, [
      [...INTERNAL_TEST_TITLE_IDS],
      data.offset,
      data.limit,
    ]);
    const results: InternalAssetResult[] = new Array(rows.length);
    let cursor = 0;
    const workerCount = Math.min(2, rows.length);
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (true) {
          const index = cursor++;
          if (index >= rows.length) return;
          results[index] = await verifyOneAsset(actor.userId, rows[index], bucket);
        }
      }),
    );
    const totalRows = await sql.query<{ count: number | string }>(
      "SELECT count(*)::int AS count FROM bridge_assets WHERE title_id = ANY($1::text[])",
      [[...INTERNAL_TEST_TITLE_IDS]],
    );
    return {
      offset: data.offset,
      processedCount: results.length,
      totalAssetCount: count(totalRows[0]?.count),
      region,
      bucket,
      maxSha256BytesPerAsset: MAX_SHA256_BYTES_PER_ASSET,
      results,
    };
  });
 AND t.legacy_id::int = ANY(x.title_ids))::int AS legacy_creator_notification_count",
  "FROM bridge_titles t",
  "WHERE t.id = ANY($1::text[])",
  "ORDER BY lower(t.name), t.name, t.id",
].join("\n");

function shapeTestRecord(row: InternalTestRow) {
  const dependencies = {
    assets: count(row.asset_count),
    assetVersions: count(row.asset_version_count),
    rightsGrants: count(row.rights_grant_count),
    legalCases: count(row.legal_case_count),
    legalEvidenceReviews: count(row.legal_evidence_count),
    qcCases: count(row.qc_case_count),
    payments: count(row.payment_count),
    entitlements: count(row.entitlement_count),
    deliveries: count(row.delivery_count),
    loopPublications: count(row.loop_publication_count),
    loopTitles: count(row.loop_title_count),
    storyConceptSubmissions: count(row.story_submission_count),
    submissionIntake: count(row.submission_intake_count),
    titleEvents: count(row.title_event_count),
    auditEvents: count(row.audit_event_count),
    documentLinks: count(row.document_link_count),
    deskNotes: count(row.desk_note_count),
    ownerSubmissions: count(row.owner_submission_count),
    ownerSubmissionEvents: count(row.owner_submission_event_count),
    titleGateCertifications: count(row.title_gate_count),
    licenses: count(row.title_license_count),
    destinationPackages: count(row.destination_package_count),
    serviceOrders: count(row.service_order_count),
    serviceQuotes: count(row.service_quote_count),
    financialLedgerRows: count(row.financial_ledger_count),
    legacyLinks: count(row.legacy_link_count),
    streamVistaOrders: count(row.streamvista_order_count),
  };
  const blockers = Object.entries(dependencies)
    .filter(([, value]) => value > 0)
    .map(([name, value]) => name + ": " + value);
  if (row.status !== "DRAFT") blockers.push("lifecycle status: " + row.status);
  if (row.merged_into_title_id) blockers.push("merged title reference exists");
  if (row.archived_at) blockers.push("already archived");
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    status: row.status,
    mergedIntoTitleId: row.merged_into_title_id,
    archivedAt: iso(row.archived_at),
    archiveReason: row.archive_reason,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    assetCount: count(row.asset_count),
    assetKeyCount: count(row.asset_key_count),
    assetVerifiedCount: count(row.asset_verified_count),
    assetHashCount: count(row.asset_hash_count),
    assetSizeCount: count(row.asset_size_count),
    dependencies,
    archiveEligible: blockers.length === 0,
    archiveBlockers: blockers,
  };
}

export const listInternalTestRecords = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await requireSuperAdmin(context.userId);
    const sql = await getSql();
    const rows = await sql.query<InternalTestRow>(LIST_TEST_RECORDS_SQL, [[...INTERNAL_TEST_TITLE_IDS]]);
    const records = rows.map(shapeTestRecord);
    return {
      records,
      summary: {
        recordCount: records.length,
        expectedRecordCount: INTERNAL_TEST_TITLE_IDS.length,
        missingRecordIds: INTERNAL_TEST_TITLE_IDS.filter((id) => !records.some((record) => record.id === id)),
        assetCount: records.reduce((sum, row) => sum + row.assetCount, 0),
        archiveEligibleCount: records.filter((row) => row.archiveEligible).length,
        archivedCount: records.filter((row) => row.archivedAt !== null).length,
      },
    };
  });

type InternalAssetRow = {
  id: string;
  title_id: string;
  title_name: string;
  kind: string;
  s3_key: string | null;
  content_type: string | null;
  byte_size: number | string | null;
  checksum_sha256: string | null;
  storage_provider: string | null;
  storage_bucket: string | null;
};

type InternalAssetResult = {
  assetId: string;
  titleId: string;
  titleName: string;
  kind: string;
  status: string;
  byteSize: number | null;
  expectedByteSize: number | null;
  contentType: string | null;
  checksumSha256: string | null;
  checksumBasis: string | null;
  etag: string | null;
  auditRecorded: boolean;
  detail?: string;
};

function safeObjectError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("(404)")) return "OCI_OBJECT_NOT_FOUND";
  if (message.includes("(401)") || message.includes("(403)")) return "OCI_ACCESS_DENIED";
  if (message.toLowerCase().includes("content type mismatch")) return "CONTENT_TYPE_MISMATCH";
  if (message.toLowerCase().includes("size mismatch")) return "BYTE_SIZE_MISMATCH";
  if (message.toLowerCase().includes("not fully configured")) return "OCI_CONFIGURATION_MISSING";
  return "OCI_VERIFICATION_ERROR";
}

async function recordAssetAudit(
  actorUserId: string,
  asset: InternalAssetRow,
  result: InternalAssetResult,
  bucket: string,
) {
  const action =
    result.status === "SHA256_MATCHED_EXISTING" || result.status === "SHA256_BASELINE_CAPTURED"
      ? "asset.oci_readonly_verified"
      : "asset.oci_readonly_verification_review";
  await writeAudit({
    actorUserId,
    action,
    entityType: "bridge_asset",
    entityId: asset.id,
    metadata: {
      titleId: asset.title_id,
      assetKind: asset.kind,
      provider: "OCI",
      bucket,
      status: result.status,
      verificationMethod: result.checksumSha256 ? "HEAD_GET_SHA256" : "HEAD_ONLY",
      byteSize: result.byteSize,
      expectedByteSize: result.expectedByteSize,
      contentType: result.contentType,
      checksumSha256: result.checksumSha256,
      checksumBasis: result.checksumBasis,
      etag: result.etag,
      objectKeyExposed: false,
      assetRowUpdated: false,
      titleRightsLegalPublicationChanged: false,
    },
  });
}

const ASSET_BATCH_SQL = [
  "SELECT a.id, a.title_id, t.name AS title_name, a.kind, a.s3_key,",
  "       a.content_type, a.byte_size, a.checksum_sha256,",
  "       a.storage_provider, a.storage_bucket",
  "FROM bridge_assets a",
  "JOIN bridge_titles t ON t.id = a.title_id",
  "WHERE t.id = ANY($1::text[])",
  "ORDER BY lower(t.name), t.name, a.created_at, a.id",
  "OFFSET $2 LIMIT $3",
].join("\n");

async function verifyOneAsset(
  actorUserId: string,
  asset: InternalAssetRow,
  bucket: string,
): Promise<InternalAssetResult> {
  const expectedByteSize = asset.byte_size == null ? null : count(asset.byte_size);
  const base = {
    assetId: asset.id,
    titleId: asset.title_id,
    titleName: asset.title_name,
    kind: asset.kind,
    expectedByteSize,
  };
  let result: InternalAssetResult;
  try {
    if (!asset.s3_key || !asset.s3_key.trim()) {
      result = { ...base, status: "MISSING_OBJECT_KEY", byteSize: null, contentType: asset.content_type, checksumSha256: null, checksumBasis: null, etag: null, auditRecorded: false };
    } else if (asset.storage_provider && asset.storage_provider !== "OCI") {
      result = { ...base, status: "UNEXPECTED_STORAGE_PROVIDER", byteSize: null, contentType: asset.content_type, checksumSha256: null, checksumBasis: null, etag: null, auditRecorded: false };
    } else if (asset.storage_bucket && asset.storage_bucket !== bucket) {
      result = { ...base, status: "UNEXPECTED_STORAGE_BUCKET", byteSize: null, contentType: asset.content_type, checksumSha256: null, checksumBasis: null, etag: null, auditRecorded: false };
    } else {
      const head = await verifyObject(asset.s3_key, asset.content_type, bucket);
      if (expectedByteSize !== null && expectedByteSize !== head.byteSize) {
        result = {
          ...base,
          status: "BYTE_SIZE_MISMATCH",
          byteSize: head.byteSize,
          contentType: head.contentType,
          checksumSha256: null,
          checksumBasis: null,
          etag: head.etag,
          auditRecorded: false,
          detail: "Stored Bridge byte size differs from OCI HEAD metadata.",
        };
      } else if (head.byteSize > MAX_SHA256_BYTES_PER_ASSET) {
        result = {
          ...base,
          status: "OBJECT_PRESENT_SHA256_DEFERRED_SIZE_LIMIT",
          byteSize: head.byteSize,
          contentType: head.contentType,
          checksumSha256: null,
          checksumBasis: null,
          etag: head.etag,
          auditRecorded: false,
          detail: "OCI HEAD succeeded; full-object hashing was skipped because the object exceeds the 25 MiB per-object streaming limit.",
        };
      } else {
        const inspected = await inspectObjectSha256(
          asset.s3_key,
          head.byteSize,
          asset.content_type,
          bucket,
          MAX_SHA256_BYTES_PER_ASSET,
        );
        if (inspected.status === "SIZE_LIMIT") {
          result = {
            ...base,
            status: "OBJECT_PRESENT_SHA256_DEFERRED_SIZE_LIMIT",
            byteSize: inspected.byteSize,
            contentType: inspected.contentType,
            checksumSha256: null,
            checksumBasis: null,
            etag: inspected.etag ?? head.etag,
            auditRecorded: false,
            detail: "OCI HEAD succeeded; full-object hashing exceeded the 25 MiB streaming limit.",
          };
        } else if (asset.checksum_sha256 && asset.checksum_sha256.toLowerCase() !== inspected.sha256.toLowerCase()) {
          result = {
            ...base,
            status: "CHECKSUM_MISMATCH",
            byteSize: inspected.byteSize,
            contentType: inspected.contentType,
            checksumSha256: inspected.sha256,
            checksumBasis: "Compared with an existing Bridge checksum.",
            etag: inspected.etag ?? head.etag,
            auditRecorded: false,
            detail: "Computed OCI SHA-256 does not match the stored Bridge checksum.",
          };
        } else {
          result = {
            ...base,
            status: asset.checksum_sha256 ? "SHA256_MATCHED_EXISTING" : "SHA256_BASELINE_CAPTURED",
            byteSize: inspected.byteSize,
            contentType: inspected.contentType,
            checksumSha256: inspected.sha256,
            checksumBasis: asset.checksum_sha256
              ? "Matched a previously stored checksum."
              : "New read-only fingerprint; no prior expected checksum was present to compare.",
            etag: inspected.etag ?? head.etag,
            auditRecorded: false,
          };
        }
      }
    }
  } catch (error) {
    result = {
      ...base,
      status: safeObjectError(error),
      byteSize: null,
      contentType: asset.content_type,
      checksumSha256: null,
      checksumBasis: null,
      etag: null,
      auditRecorded: false,
      detail: "OCI verification did not complete. No asset metadata was changed.",
    };
  }

  try {
    await recordAssetAudit(actorUserId, asset, result, bucket);
    result.auditRecorded = true;
  } catch {
    result.status = "AUDIT_LEDGER_WRITE_FAILED";
    result.auditRecorded = false;
    result.detail = "OCI result was obtained, but the audit ledger write failed. No asset metadata was changed.";
  }
  return result;
}

const verifyInput = z.object({
  offset: z.number().int().min(0).max(1000).default(0),
  limit: z.number().int().min(1).max(DEFAULT_BATCH_SIZE).default(DEFAULT_BATCH_SIZE),
});

export const verifyInternalTestAssets = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(verifyInput)
  .handler(async ({ context, data }) => {
    const actor = await requireSuperAdmin(context.userId);
    const region = bridgeEnv.ociRegion();
    const bucket = bridgeEnv.ociBucket();
    if (region !== PRODUCTION_OCI_REGION || bucket !== PRODUCTION_OCI_BUCKET) {
      throw new Error("OCI verification blocked: configured target is not the approved Crayons Bridge Production bucket.");
    }
    const sql = await getSql();
    const rows = await sql.query<InternalAssetRow>(ASSET_BATCH_SQL, [
      [...INTERNAL_TEST_TITLE_IDS],
      data.offset,
      data.limit,
    ]);
    const results: InternalAssetResult[] = new Array(rows.length);
    let cursor = 0;
    const workerCount = Math.min(2, rows.length);
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (true) {
          const index = cursor++;
          if (index >= rows.length) return;
          results[index] = await verifyOneAsset(actor.userId, rows[index], bucket);
        }
      }),
    );
    const totalRows = await sql.query<{ count: number | string }>(
      "SELECT count(*)::int AS count FROM bridge_assets WHERE title_id = ANY($1::text[])",
      [[...INTERNAL_TEST_TITLE_IDS]],
    );
    return {
      offset: data.offset,
      processedCount: results.length,
      totalAssetCount: count(totalRows[0]?.count),
      region,
      bucket,
      maxSha256BytesPerAsset: MAX_SHA256_BYTES_PER_ASSET,
      results,
    };
  });
