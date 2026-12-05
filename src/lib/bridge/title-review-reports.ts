import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { canAccessDashboard } from "./rbac";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";

type GateStatus = "PASS" | "FAIL" | "BLOCKED" | "NOT VERIFIED";
type Row = Record<string, any>;

function normalized(value: unknown) {
  return String(value ?? "").trim().toUpperCase();
}

function arrayValues(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((entry) => normalized(entry));
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed.map((entry) => normalized(entry));
    } catch { /* retain scalar fallback */ }
    return value.split(/[;,]/).map((entry) => normalized(entry)).filter(Boolean);
  }
  return [];
}

function latestBy<T extends Row>(rows: T[], key: string, timestamp = "created_at") {
  const result = new Map<string, T>();
  for (const row of rows) {
    const id = String(row[key]);
    const old = result.get(id);
    if (!old || String(row[timestamp] ?? "") > String(old[timestamp] ?? "")) result.set(id, row);
  }
  return result;
}

function makeReport(domain: "QC" | "LEGAL" | "RIGHTS", status: GateStatus, summary: string, evidence: unknown[], missing: string[] = []) {
  return { domain, status, summary, evidence, missing };
}

function qcReport(cases: Row[], titleId: string) {
  const item = latestBy(cases, "title_id").get(titleId);
  if (!item) return makeReport("QC", "NOT VERIFIED", "No persisted QC case is recorded.", [], ["Independent QC reviewer decision"]);
  const status = normalized(item.status);
  const reviewerValid = item.reviewed_by && item.reviewed_at && item.reviewer_role === "qc_reviewer";
  const evidence = [{
    caseId: item.id, status: item.status, assetVersionId: item.asset_version_id,
    reviewerRole: item.reviewer_role ?? null, reviewedAt: item.reviewed_at,
    automatedFindings: item.automated_findings, reviewerFindings: item.reviewer_findings,
  }];
  if (status === "PASSED" && reviewerValid) return makeReport("QC", "PASS", "QC PASSED with a recorded QC Reviewer decision.", evidence);
  if (["FAILED", "REJECTED"].includes(status)) return makeReport("QC", "FAIL", "The latest QC case records failure or rejection.", evidence);
  return makeReport("QC", "BLOCKED", "QC is not independently recorded as passed by a QC Reviewer.", evidence,
    [!reviewerValid ? "QC Reviewer identity and decision timestamp" : "QC PASS decision"]);
}

function legalReport(cases: Row[], documents: Row[], reviewEvents: Row[], titleId: string) {
  const item = latestBy(cases, "title_id").get(titleId);
  const docs = documents.filter((doc) => doc.title_id === titleId);
  const events = reviewEvents.filter((event) => event.title_id === titleId);
  const latestEvent = events.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
  const allDocsVerified = docs.length > 0 && docs.every((doc) =>
    normalized(doc.status) === "VERIFIED" && Boolean(doc.confirmed_by && doc.verified_at && doc.checksum_sha256));
  const authorizedReviewer = latestEvent?.reviewer_role === "legal_reviewer";
  const approvedEvent = latestEvent && ["APPROVED", "APPROVE", "PASS"].includes(normalized(latestEvent.decision));
  const evidence = {
    legalCase: item ? { id: item.id, status: item.status, classification: item.classification, reviewedBy: item.reviewed_by, reviewedAt: item.reviewed_at, rightsGrantId: item.rights_grant_id } : null,
    evidenceDocuments: docs.map((doc) => ({
      id: doc.id, fileName: doc.file_name, documentType: doc.document_type, status: doc.status,
      confirmedBy: doc.confirmed_by, verifiedAt: doc.verified_at, checksumRecorded: Boolean(doc.checksum_sha256),
      rightsGrantId: doc.rights_grant_id,
    })),
    latestReview: latestEvent ? { decision: latestEvent.decision, reviewerRole: latestEvent.reviewer_role, reviewedAt: latestEvent.created_at, note: latestEvent.reviewer_note } : null,
  };
  if (!item) return makeReport("LEGAL", "NOT VERIFIED", "No persisted Legal case is recorded.", [evidence], ["Legal case", "Linked legal evidence", "Independent Legal Reviewer decision"]);
  if (["REJECTED", "ACTION_REQUIRED", "FAILED"].includes(normalized(item.status))) {
    return makeReport("LEGAL", "FAIL", "The latest Legal case requires corrective action or records rejection.", [evidence]);
  }
  const caseApproved = normalized(item.status) === "APPROVED" && Boolean(item.reviewed_by && item.reviewed_at);
  const missing = [
    ...(caseApproved ? [] : ["Legal case APPROVED with reviewer and timestamp"]),
    ...(approvedEvent && authorizedReviewer ? [] : ["Latest decision by an authorized Legal Reviewer"]),
    ...(allDocsVerified ? [] : ["At least one linked legal evidence document with VERIFIED status, confirmation, timestamp and SHA-256"]),
  ];
  return missing.length
    ? makeReport("LEGAL", "BLOCKED", "Legal clearance is not independently evidenced as complete.", [evidence], missing)
    : makeReport("LEGAL", "PASS", "Legal case, reviewer event and linked evidence records are verified.", [evidence]);
}

function rightsReport(grants: Row[], legalCases: Row[], legalEvents: Row[], legalDocs: Row[], titleId: string, now: number) {
  const item = latestBy(grants, "title_id").get(titleId);
  if (!item) return makeReport("RIGHTS", "NOT VERIFIED", "No persisted rights grant is recorded.", [], ["Approved worldwide TVOD rights grant"]);
  const territories = arrayValues(item.territories);
  const media = arrayValues(item.media);
  const start = item.window_start ? Date.parse(String(item.window_start)) : Number.NaN;
  const end = item.window_end ? Date.parse(String(item.window_end)) : Number.NaN;
  const currentWindow = Number.isFinite(start) && Number.isFinite(end) && start <= now && end >= now;
  const worldwide = territories.some((value) => ["WORLDWIDE", "WORLD", "ALL TERRITORIES", "001"].includes(value));
  const tvod = media.some((value) => ["TVOD", "TRANSACTIONAL VIDEO ON DEMAND"].includes(value));
  const legalCase = legalCases.filter((entry) => entry.title_id === titleId && entry.rights_grant_id === item.id)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
  const legalEvent = legalEvents.filter((entry) => entry.title_id === titleId && entry.grant_id === item.id)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
  const grantDocs = legalDocs.filter((doc) => doc.title_id === titleId && doc.rights_grant_id === item.id);
  const legalApproved = normalized(legalCase?.status) === "APPROVED" && Boolean(legalCase?.reviewed_by && legalCase?.reviewed_at) &&
    ["APPROVED", "APPROVE", "PASS"].includes(normalized(legalEvent?.decision)) && legalEvent?.reviewer_role === "legal_reviewer";
  const evidence = [{
    grantId: item.id, grantType: item.grant_type, status: item.status, territories: item.territories, media: item.media,
    languages: item.languages, windowStart: item.window_start, windowEnd: item.window_end, exclusivity: item.exclusivity,
    checks: { active: normalized(item.status) === "ACTIVE", currentWindow, worldwide, tvod, legalApproved,
      linkedVerifiedEvidence: grantDocs.length > 0 && grantDocs.every((doc) => normalized(doc.status) === "VERIFIED" && doc.confirmed_by && doc.verified_at && doc.checksum_sha256) },
  }];
  if (["REVOKED", "REJECTED", "EXPIRED"].includes(normalized(item.status))) {
    return makeReport("RIGHTS", "FAIL", "The latest rights grant is revoked, rejected or expired.", evidence);
  }
  const verifiedGrantDocs = grantDocs.length > 0 && grantDocs.every((doc) =>
    normalized(doc.status) === "VERIFIED" && Boolean(doc.confirmed_by && doc.verified_at && doc.checksum_sha256));
  const missing = [
    ...(normalized(item.status) === "ACTIVE" ? [] : ["Rights grant ACTIVE"]),
    ...(currentWindow ? [] : ["Current, bounded rights window"]),
    ...(worldwide ? [] : ["Worldwide territory explicitly recorded"]),
    ...(tvod ? [] : ["TVOD exploitation explicitly recorded"]),
    ...(legalApproved ? [] : ["Linked rights grant approved by Legal Reviewer"]),
    ...(verifiedGrantDocs ? [] : ["Verified evidence linked to this rights grant"]),
  ];
  return missing.length
    ? makeReport("RIGHTS", "BLOCKED", "Rights scope or supporting legal evidence is incomplete.", evidence, missing)
    : makeReport("RIGHTS", "PASS", "Active worldwide TVOD rights and linked legal approval are evidenced.", evidence);
}

export const listTitleReviewReports = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId, context.aal);
    if (!canAccessDashboard(actor)) throw new Error("Forbidden");
    const sql = await getSql();
    const [titles, qcCases, legalCases, rightsGrants, genericLinks, legalDocuments, legalReviewEvents, packages, publications, assets] = await Promise.all([
      sql`select id, name, status, owner_account_type, language, content_type, synopsis, year, runtime_minutes, country_of_origin, master_key, poster_key, updated_at from bridge_titles order by updated_at desc limit 300`,
      sql`select c.id, c.title_id, c.asset_version_id, c.status, c.automated_findings, c.reviewer_findings, c.reviewed_by, c.reviewed_at, c.created_at, p.internal_role as reviewer_role
          from bridge_qc_cases c left join bridge_profiles p on p.user_id = c.reviewed_by order by c.created_at desc limit 1000`,
      sql`select id, title_id, status, classification, reviewed_by, reviewed_at, created_at, rights_grant_id
          from bridge_legal_cases order by created_at desc limit 1000`,
      sql`select id, title_id, grant_type, territories, languages, media, window_start, window_end, exclusivity, status, created_by, created_at
          from bridge_rights_grants order by created_at desc limit 1000`,
      sql`select d.id, l.title_id, d.document_type, d.file_name, d.status, d.verified_at, d.revoked_at, l.evidence_type, l.created_at as linked_at
          from bridge_title_document_links l join bridge_creator_documents d on d.id = l.document_id
          order by l.created_at desc limit 1000`,
      sql`select id, title_id, submitted_by, document_type, file_name, status, confirmed_by, verified_at, created_at, rights_grant_id, checksum_sha256
          from bridge_legal_evidence_documents order by created_at desc limit 1000`,
      sql`select e.id, e.title_id, e.grant_id, e.reviewer_user_id, e.decision, e.reviewer_note, e.created_at, p.internal_role as reviewer_role
          from bridge_legal_review_events e left join bridge_profiles p on p.user_id = e.reviewer_user_id
          order by e.created_at desc limit 1000`,
      sql`select id, title_id, destination, package_version, rights_grant_id, qc_case_id, legal_case_id, readiness_state, authorized_by, authorized_at, created_at
          from bridge_destination_packages order by created_at desc limit 500`,
      sql`select id, bridge_title_id, loop_title_id, authorization_status, territories, languages, exploitation_models, window_start, window_end, approved_by, approved_at, revoked_at, updated_at
          from bridge_loop_publications order by updated_at desc limit 500`,
      sql`select id, title_id, kind, content_type, byte_size, created_at from bridge_assets order by created_at desc limit 2000`,
    ]);
    const now = Date.now();
    const latestPackages = latestBy(packages, "title_id");
    const latestPublications = latestBy(publications, "bridge_title_id", "updated_at");
    const reports = titles.map((title: Row) => {
      const qc = qcReport(qcCases, title.id);
      const legal = legalReport(legalCases, legalDocuments, legalReviewEvents, title.id);
      const rights = rightsReport(rightsGrants, legalCases, legalReviewEvents, legalDocuments, title.id, now);
      const pkg = latestPackages.get(title.id) ?? null;
      const pkgReady = Boolean(pkg && normalized(pkg.readiness_state) === "READY" && pkg.authorized_by && pkg.authorized_at);
      const publication = latestPublications.get(title.id) ?? null;
      const titleAssets = assets.filter((asset: Row) => asset.title_id === title.id);
      const files = [
        ...genericLinks.filter((doc: Row) => doc.title_id === title.id).map((doc: Row) => ({ ...doc, evidenceSource: "TITLE_DOCUMENT_LINK" })),
        ...legalDocuments.filter((doc: Row) => doc.title_id === title.id).map((doc: Row) => ({ ...doc, evidenceSource: "LEGAL_EVIDENCE_DOCUMENT" })),
        ...titleAssets.map((asset: Row) => ({ id: asset.id, file_name: asset.kind, document_type: asset.kind, status: "REGISTERED", evidenceSource: "TITLE_ASSET", content_type: asset.content_type, byte_size: asset.byte_size, created_at: asset.created_at })),
      ];
      const metadataChecks = [
        ["Title name", Boolean(String(title.name ?? "").trim())],
        ["Content type", Boolean(String(title.content_type ?? "").trim())],
        ["Primary language", Boolean(String(title.language ?? "").trim())],
        ["Synopsis", String(title.synopsis ?? "").trim().length >= 20],
        ["Release year", Boolean(title.year)],
        ["Runtime", Boolean(title.runtime_minutes)],
      ];
      const assetChecks = [
        ["Main master", titleAssets.some((asset: Row) => asset.kind === "master" && Number(asset.byte_size ?? 0) > 0)],
        ["Poster / key artwork", titleAssets.some((asset: Row) => ["poster", "poster_vertical", "poster_horizontal"].includes(String(asset.kind)) && Number(asset.byte_size ?? 0) > 0)],
        ["Private screener", titleAssets.some((asset: Row) => asset.kind === "screener" && Number(asset.byte_size ?? 0) > 0)],
      ];
      const submissionMissing = [
        ...metadataChecks.filter(([, ok]) => !ok).map(([label]) => String(label)),
        ...assetChecks.filter(([, ok]) => !ok).map(([label]) => String(label)),
      ];
      const corePass = [qc.status, legal.status, rights.status].every((status) => status === "PASS") && pkgReady;
      return {
        title: { id: title.id, name: title.name, lifecycleStatus: title.status, ownerAccountType: title.owner_account_type, language: title.language, updatedAt: title.updated_at },
        reports: { qc, legal, rights },
        submission: {
          metadataComplete: metadataChecks.every(([, ok]) => ok),
          metadata: { contentType: title.content_type, language: title.language, synopsisPresent: Boolean(String(title.synopsis ?? "").trim()), year: title.year, runtimeMinutes: title.runtime_minutes },
          assetChecks: assetChecks.map(([label, present]) => ({ label: String(label), present: Boolean(present) })),
          completeItems: metadataChecks.filter(([, ok]) => ok).length + assetChecks.filter(([, ok]) => ok).length,
          requiredItems: metadataChecks.length + assetChecks.length,
          missing: submissionMissing,
        },
        files,
        package: pkg ? { id: pkg.id, destination: pkg.destination, readinessState: pkg.readiness_state, rightsGrantId: pkg.rights_grant_id,
          qcCaseId: pkg.qc_case_id, legalCaseId: pkg.legal_case_id, authorizedByRecorded: Boolean(pkg.authorized_by), authorizedAt: pkg.authorized_at } : null,
        publication: publication ? { authorizationStatus: publication.authorization_status, loopTitleId: publication.loop_title_id,
          approvedByRecorded: Boolean(publication.approved_by), approvedAt: publication.approved_at, revokedAt: publication.revoked_at,
          windowStart: publication.window_start, windowEnd: publication.window_end } : null,
        overall: corePass ? "PASS" : "BLOCKED",
        publicationAuthorized: Boolean(publication && normalized(publication.authorization_status) === "AUTHORIZED" &&
          publication.approved_by && publication.approved_at && !publication.revoked_at),
        note: "Read-only evidence report. A PASS report is not publication authorization; the independent Bridge publication workflow remains authoritative.",
      };
    });
    return JSON.parse(JSON.stringify({ generatedAt: new Date(now).toISOString(), reports }, (_, value) => typeof value === "bigint" ? value.toString() : value));
  });
