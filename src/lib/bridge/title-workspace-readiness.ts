export type WorkspaceGateStatus = "PASS" | "BLOCKED" | "NOT VERIFIED";

export const JANANAM_TVOD_TITLE_ID = "cb8c141dc72d727a53a4f35d8851e100";

type QcRecord = {
  status: string;
  reviewer_findings?: Array<{ masterKey?: string | null }>;
} | null | undefined;

type GrantRecord = {
  id: string;
  status: string;
  languages: string[];
  territories: string[];
  window_start: string;
  window_end: string;
  evidence: Array<{
    commercialTerms?: {
      rightsOwnerSharePct?: number;
      distributorSharePct?: number;
      exploitationModel?: string;
    };
  }>;
};

type EvidenceDocument = {
  evidence_type: string;
  status: string;
  revoked_at: string | null;
  legal_review_decision: string | null;
};

type LicenseRecord = {
  status: string;
  rights_grant_id: string;
  owner_accepted_at: string | null;
};

export function assessTitleWorkspaceReadiness(input: {
  loading?: boolean;
  error?: boolean;
  titleId: string;
  titleLanguage: string;
  masterKey: string | null;
  qc?: QcRecord;
  qcReviewerVerified?: boolean;
  grants?: GrantRecord[];
  documents?: EvidenceDocument[];
  legalStatus?: string | null;
  licenses?: LicenseRecord[];
  publicationActive?: boolean;
  now?: number;
  independentLegalReviewerVerified?: boolean;
  verifiedSuperAdminApproval?: boolean;
}) {
  if (input.loading || input.error) {
    return {
      qc: "NOT VERIFIED" as WorkspaceGateStatus,
      rights: "NOT VERIFIED" as WorkspaceGateStatus,
      licensing: "NOT VERIFIED" as WorkspaceGateStatus,
      publish: "NOT VERIFIED" as WorkspaceGateStatus,
      reasons: ["Evidence service is loading or unavailable."],
    };
  }

  const qcRecordMatchesMaster = input.qc?.status === "PASSED" &&
    Boolean(input.masterKey) &&
    input.qc.reviewer_findings?.some((finding) => finding.masterKey === input.masterKey);
  const qc = !qcRecordMatchesMaster
    ? input.qc?.status === "ACTION_REQUIRED" || input.qc?.status === "REJECTED"
      ? "BLOCKED" as WorkspaceGateStatus
      : "NOT VERIFIED" as WorkspaceGateStatus
    : input.qcReviewerVerified
      ? "PASS" as WorkspaceGateStatus
      : "NOT VERIFIED" as WorkspaceGateStatus;

  const grants = input.grants ?? [];
  const documents = input.documents ?? [];
  const now = input.now ?? Date.now();
  const activeGrants = grants.filter((grant) => {
    const start = new Date(grant.window_start).getTime();
    const end = new Date(grant.window_end).getTime();
    return grant.status === "VALID" && Number.isFinite(start) && Number.isFinite(end) &&
      start <= now && end > now;
  });
  const agreement = documents.some((document) =>
    /AGREEMENT|DISTRIBUTION_CONTRACT|LICENCE/i.test(document.evidence_type) &&
    document.status === "VERIFIED" && !document.revoked_at &&
    document.legal_review_decision === "ACCEPTED_AS_EVIDENCE");
  const ownership = documents.some((document) =>
    /OWNERSHIP|CHAIN_OF_TITLE/i.test(document.evidence_type) &&
    document.status === "VERIFIED" && !document.revoked_at &&
    document.legal_review_decision === "ACCEPTED_AS_EVIDENCE");

  const rightsReasons: string[] = [];
  if (grants.length !== 1 || activeGrants.length !== 1) {
    rightsReasons.push("Exactly one unambiguous, currently active VALID grant is not established.");
  } else {
    const grant = activeGrants[0];
    if (!grant.languages.some((language) => language.toLowerCase() === input.titleLanguage.toLowerCase())) {
      rightsReasons.push("Grant language does not match the title language.");
    }
    if (!grant.territories.length) rightsReasons.push("Grant territory is missing.");
    const terms = grant.evidence?.find((entry) => entry.commercialTerms)?.commercialTerms;
    if (input.titleId === JANANAM_TVOD_TITLE_ID) {
      if (terms?.rightsOwnerSharePct !== 80 || terms?.distributorSharePct !== 20 || terms?.exploitationModel !== "TVOD") {
        rightsReasons.push("Jananam-specific executed-agreement terms are not independently evidenced as 80:20 TVOD.");
      }
    } else if (
      !terms ||
      typeof terms.rightsOwnerSharePct !== "number" ||
      typeof terms.distributorSharePct !== "number" ||
      terms.rightsOwnerSharePct <= 0 ||
      terms.distributorSharePct <= 0 ||
      terms.rightsOwnerSharePct + terms.distributorSharePct !== 100 ||
      !terms.exploitationModel?.trim()
    ) {
      rightsReasons.push("This title's own executed-agreement commercial terms are missing or incomplete; do not apply Jananam's special 80:20 TVOD terms.");
    }
  }
  if (!agreement) rightsReasons.push("A linked, verified, independently accepted agreement is missing.");
  if (!ownership) rightsReasons.push("A linked, verified, independently accepted ownership-chain document is missing.");
  if (input.legalStatus !== "APPROVED") rightsReasons.push("Recorded Legal case is not APPROVED.");

  const identityReasons: string[] = [];
  if (!input.independentLegalReviewerVerified) {
    identityReasons.push("Independent Legal Reviewer identity and approval are NOT VERIFIED.");
  }
  if (!input.verifiedSuperAdminApproval) {
    identityReasons.push("Separate final approval by the verified Global Super Admin is NOT VERIFIED.");
  }
  const allRightsReasons = [...rightsReasons, ...identityReasons];
  const rights = rightsReasons.length
    ? "BLOCKED" as WorkspaceGateStatus
    : identityReasons.length
      ? "NOT VERIFIED" as WorkspaceGateStatus
      : "PASS" as WorkspaceGateStatus;

  const licenses = input.licenses ?? [];
  const licensing = rights !== "PASS"
    ? rights
    : licenses.length === 1 && ["APPROVED", "AUTHORIZED"].includes(licenses[0].status) &&
      Boolean(licenses[0].owner_accepted_at) && licenses[0].rights_grant_id === activeGrants[0]?.id
      ? "PASS" as WorkspaceGateStatus
      : "BLOCKED" as WorkspaceGateStatus;

  const publish = licensing !== "PASS"
    ? licensing
    : input.publicationActive ? "PASS" as WorkspaceGateStatus : "BLOCKED" as WorkspaceGateStatus;

  return { qc, rights, licensing, publish, reasons: [...allRightsReasons, ...(qc === "NOT VERIFIED" ? ["QC reviewer identity is NOT VERIFIED."] : [])] };
}
