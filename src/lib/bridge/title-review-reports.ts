import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { canAccessAdminWorkstations } from "./rbac";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";

type GateStatus = "PASS" | "FAIL" | "BLOCKED" | "NOT VERIFIED";

function normalized(value: unknown) {
  return String(value ?? "").trim().toUpperCase();
}

function latestByTitle<T extends { title_id: string; created_at?: string | null }>(rows: T[]) {
  const latest = new Map<string, T>();
  for (const row of rows) {
    const previous = latest.get(row.title_id);
    if (!previous || String(row.created_at ?? "") > String(previous.created_at ?? "")) {
      latest.set(row.title_id, row);
    }
  }
  return latest;
}

function report(
  domain: "QC" | "LEGAL" | "RIGHTS",
  status: GateStatus,
  summary: string,
  evidence: unknown[],
  missing: string[],
) {
  return { domain, status, summary, evidence, missing };
}

function qcReport(rows: any[], titleId: string) {
  const item = latestByTitle(rows).get(titleId);
  if (!item) return report("QC", "NOT VERIFIED", "No persisted QC case is recorded.", [], ["Independent QC review and decision"]);
  const state = normalized(item.status);
  const reviewerRecorded = Boolean(item.reviewed_by && item.reviewed_at);
  const evidence = [{
    caseId: item.id,
    status: item.status,
    assetVersionId: item.asset_version_id,
    reviewerRecorded,
    reviewedAt: item.reviewed_at,
    automatedFindings: item.automated_findings,
    reviewerFindings: item.reviewer_findings,
  }];
  if (state === "PASSED" && reviewerRecorded) {
    return report("QC", "PASS", "The latest persisted QC case is PASSED with reviewer metadata.", evidence, []);
  }
  if (state === "FAILED" || state === "REJECTED") {
    return report("QC", "FAIL", "The latest persisted QC case records a failed decision.", evidence, []);
  }
  return report("QC", "BLOCKED", "QC is not independently recorded as PASSED.", evidence, reviewerRecorded ? ["QC PASS decision"] : ["QC reviewer decision and timestamp"]);
}

function legalReport(rows: any[], titleId: string, documents: any[]) {
  const item = latestByTitle(rows).get(titleId);
  const linkedEvidence = documents.filter((document) => document.title_id === titleId).map((document) => ({
    documentId: document.id,
    fileName: document.file_name,
    documentType: document.document_type,
    linkType: document.evidence_type,
    documentStatus: document.status,
    verifiedAt: document.verified_at,
    revokedAt: document.revoked_at,
  }));
  if (!item) {
    return report("LEGAL", "NOT VERIFIED", "No persisted Legal case is recorded. Uploaded files alone do not constitute Legal approval.", linkedEvidence, ["Independent Legal review", "Evidence assessment and recorded decision"]);
  }
  const state = normalized(item.status);
  const reviewerRecorded = Boolean(item.reviewed_by && item.reviewed_at);
  const evidenceRecorded = item.evidence !== null && item.evidence !== undefined;
  const evidence = [{
    caseId: item.id,
    status: item.status,
    classification: item.classification,
    reviewerRecorded,
    reviewedAt: item.reviewed_at,
    evidence: item.evidence,
    restrictions: item.restrictions,
  }, ...linkedEvidence];
  if (state === "APPROVED" && reviewerRecorded && evidenceRecorded) {
    return report("LEGAL", "PASS", "The latest Legal case is APPROVED with reviewer metadata and a persisted evidence field.", evidence, []);
  }
  if (state === "REJECTED" || state === "ACTION_REQUIRED" || state === "FAILED") {
    return report("LEGAL", "FAIL", "The latest Legal case requires corrective action or records rejection.", evidence, []);
  }
  return report("LEGAL", "BLOCKED", "Legal approval is not independently recorded as complete.", evidence, [
    ...(reviewerRecorded ? [] : ["Authorized Legal reviewer decision and timestamp"]),
    ...(evidenceRecorded ? [] : ["Legal evidence assessment"]),
  ]);
}

function asArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((entry) => normalized(entry));
  if (typeof value === "string") return value.split(/[;,]/).map((entry) => normalized(entry)).filter(Boolean);
  return [];
}

function rightsReport(rows: any[], titleId: string, now: number) {
  const item = latestByTitle(rows).get(titleId);
  if (!item) return report("RIGHTS", "NOT VERIFIED", "No persisted rights grant is recorded.", [], ["Executed/approved rights grant", "Worldwide TVOD scope and valid license window"]);
  const state = normalized(item.status);
  const territories = asArray(item.territories);
  const media = asArray(item.media);
  const startsAt = item.window_start ? Date.parse(String(item.window_start)) : Number.NaN;
  const endsAt = item.window_end ? Date.parse(String(item.window_end)) : Number.NaN;
  const windowValid = Number.isFinite(startsAt) && Number.isFinite(endsAt) && startsAt <= now && endsAt >= now;
  const worldwide = territories.some((value) => ["WORLDWIDE", "WORLD", "ALL TERRITORIES"].includes(value));
  const tvod = media.some((value) => ["TVOD", "TRANSACTIONAL VIDEO ON DEMAND"].includes(value));
  const reviewerOrCreatorRecorded = Boolean(item.created_by && item.created_at);
  const evidence = [{
    grantId: item.id,
    grantType: item.grant_type,
    status: item.status,
    territories: item.territories,
    languages: item.languages,
    media: item.media,
    windowStart: item.window_start,
    windowEnd: item.window_end,
    exclusivity: item.exclusivity,
    createdByRecorded: reviewerOrCreatorRecorded,
    createdAt: item.created_at,
    checks: { activeStatus: state === "ACTIVE", validCurrentWindow: windowValid, worldwide, tvod },
  }];
  if (state === "REVOKED" || state === "REJECTED" || state === "EXPIRED") {
    return report("RIGHTS", "FAIL", "The latest rights grant is revoked, rejected, or expired.", evidence, []);
  }
  const missing = [
    ...(state === "ACTIVE" ? [] : ["Active rights grant"]),
    ...(windowValid ? [] : ["Current, bounded license window"]),
    ...(worldwide ? [] : ["Worldwide territory explicitly evidenced"]),
    ...(tvod ? [] : ["TVOD exploitation explicitly evidenced"]),
  ];
  if (!missing.length) return report("RIGHTS", "PASS", "The latest grant is active for a current worldwide TVOD window.", evidence, []);
  return report("RIGHTS", "BLOCKED", "Rights scope is incomplete or cannot be verified from the persisted grant.", evidence, missing);
}

export const listTitleReviewReports = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId, context.aal);
    if (!canAccessAdminWorkstations(actor)) throw new Error("Forbidden");

    const sql = await getSql();
    const [titles, qcCases, legalCases, rightsGrants, documents, packages, publications] = await Promise.all([
      sql`select id, name, status, owner_user_id, owner_account_type, owner_organization_id, language, updated_at
          from bridge_titles order by updated_at desc limit 300`,
      sql`select id, title_id, asset_version_id, status, automated_findings, reviewer_findings, reviewed_by, reviewed_at, created_at
          from bridge_qc_cases order by created_at desc limit 1000`,
      sql`select id, title_id, status, classification, evidence, restrictions, reviewed_by, reviewed_at, created_at
          from bridge_legal_cases order by created_at desc limit 1000`,
      sql`select id, title_id, grant_type, territories, languages, media, window_start, window_end, exclusivity, status, created_by, created_at
          from bridge_rights_grants order by created_at desc limit 1000`,
      sql`select d.id, l.title_id, d.document_type, d.file_name, d.content_type, d.byte_size, d.status, d.verified_at, d.revoked_at,
                 l.evidence_type, l.linked_by, l.created_at as linked_at
          from bridge_title_document_links l
          join bridge_creator_documents d on d.id = l.document_id
          order by l.created_at desc limit 1000`,
      sql`select id, title_id, destination, package_version, rights_grant_id, qc_case_id, legal_case_id, readiness_state,
                 authorized_by, authorized_at, commercial_model, distributor_exclusivity, revenue_share_percent, created_at
          from bridge_destination_packages order by created_at desc limit 500`,
      sql`select id, bridge_title_id, loop_title_id, authorization_status, territories, languages, exploitation_models,
                 window_start, window_end, approved_by, approved_at, revoked_at, updated_at
          from bridge_loop_publications order by updated_at desc limit 500`,
    ]);

    const now = Date.now();
    const latestPackages = new Map<string, any>();
    for (const item of packages) {
      const previous = latestPackages.get(item.title_id);
      if (!previous || String(item.created_at ?? "") > String(previous.created_at ?? "")) latestPackages.set(item.title_id, item);
    }
    const latestPublications = new Map<string, any>();
    for (const item of publications) {
      const previous = latestPublications.get(item.bridge_title_id);
      if (!previous || String(item.updated_at ?? "") > String(previous.updated_at ?? "")) latestPublications.set(item.bridge_title_id, item);
    }

    const reports = titles.map((title: any) => {
      const qc = qcReport(qcCases, title.id);
      const legal = legalReport(legalCases, title.id, documents);
      const rights = rightsReport(rightsGrants, title.id, now);
      const packageRecord = latestPackages.get(title.id) ?? null;
      const publication = latestPublications.get(title.id) ?? null;
      const packageStatus: GateStatus = !packageRecord
        ? "NOT VERIFIED"
        : normalized(packageRecord.readiness_state) === "READY" ? "PASS" : "BLOCKED";
      const allCoreGatesPass = [qc.status, legal.status, rights.status, packageStatus].every((status) => status === "PASS");
      return {
        title: { id: title.id, name: title.name, lifecycleStatus: title.status, ownerAccountType: title.owner_account_type, language: title.language, updatedAt: title.updated_at },
        reports: { qc, legal, rights },
        files: documents.filter((document: any) => document.title_id === title.id),
        package: packageRecord ? {
          id: packageRecord.id, destination: packageRecord.destination, readinessState: packageRecord.readiness_state,
          rightsGrantId: packageRecord.rights_grant_id, qcCaseId: packageRecord.qc_case_id, legalCaseId: packageRecord.legal_case_id,
          authorizedByRecorded: Boolean(packageRecord.authorized_by), authorizedAt: packageRecord.authorized_at,
          commercialModel: packageRecord.commercial_model, distributorExclusivity: packageRecord.distributor_exclusivity,
          revenueSharePercent: packageRecord.revenue_share_percent,
        } : null,
        publication: publication ? {
          authorizationStatus: publication.authorization_status, loopTitleId: publication.loop_title_id,
          approvedByRecorded: Boolean(publication.approved_by), approvedAt: publication.approved_at, revokedAt: publication.revoked_at,
          windowStart: publication.window_start, windowEnd: publication.window_end,
        } : null,
        overall: allCoreGatesPass ? "PASS" : "BLOCKED",
        publicationAuthorized: Boolean(publication && normalized(publication.authorization_status) === "AUTHORIZED" && !publication.revoked_at),
        note: "This is a read-only evidence report. PASS is not a publication authorization; only the existing independent publication workflow can authorize Loop.",
      };
    });

    return JSON.parse(JSON.stringify({ generatedAt: new Date(now).toISOString(), reports }, (_, value) => typeof value === "bigint" ? value.toString() : value));
  });
