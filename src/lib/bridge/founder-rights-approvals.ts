import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { canReadTitle } from "./rbac";
import { loadTitle } from "./titles";

export type FounderApprovalGate = "OWNERSHIP" | "LEGAL_SCOPE";

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
type JsonObject = { [key: string]: JsonValue };
type EvidenceEntry = Record<string, unknown>;
type RightsGrant = {
  id: string;
  title_id: string;
  status: string;
  territories: string[];
  languages: string[];
  media: string[];
  window_start: string | Date | null;
  window_end: string | Date | null;
  exclusivity: string | null;
  evidence: EvidenceEntry[] | null;
};
type TitleSnapshot = {
  id: string;
  name: string;
  language: string;
  ownerUserId: string;
  ownerAccountType: string;
  ownerOrganizationId: string | null;
};
type ApprovalRow = {
  id: string;
  grant_id: string;
  approval_gate: FounderApprovalGate;
  scope_snapshot: JsonObject;
  note: string;
  approved_by: string;
  approved_at: string | Date;
};

function entries(value: unknown): EvidenceEntry[] {
  return Array.isArray(value)
    ? value.filter((item): item is EvidenceEntry => Boolean(item) && typeof item === "object" && !Array.isArray(item))
    : [];
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean).sort() : [];
}

function iso(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function commercialTerms(grant: RightsGrant): Record<string, unknown> | null {
  const found = entries(grant.evidence).find((entry) =>
    entry.commercialTerms && typeof entry.commercialTerms === "object" && !Array.isArray(entry.commercialTerms),
  );
  return found?.commercialTerms as Record<string, unknown> | undefined ?? null;
}

function declarationEvidence(grant: RightsGrant): EvidenceEntry | null {
  return entries(grant.evidence).find((entry) => {
    const text = [entry.type, entry.source, entry.note, entry.scope]
      .filter((part): part is string => typeof part === "string")
      .join(" ")
      .toLowerCase();
    return Boolean(
      (typeof entry.declarationReference === "string" && entry.declarationReference.trim()) ||
      (text.includes("founder") && text.includes("declaration")) ||
      (typeof entry.type === "string" && entry.type.toUpperCase().includes("DECLARATION")),
    );
  }) ?? null;
}

function declarationReference(grant: RightsGrant): string | null {
  const evidence = declarationEvidence(grant);
  if (!evidence) return null;
  if (typeof evidence.declarationReference === "string" && evidence.declarationReference.trim()) {
    return evidence.declarationReference.trim();
  }
  if (typeof evidence.documentId === "string" && evidence.documentId.trim()) return evidence.documentId.trim();
  return typeof evidence.type === "string" ? evidence.type : "Founder ownership declaration recorded in grant evidence";
}

function titleSnapshot(title: TitleSnapshot) {
  return {
    titleId: title.id,
    titleName: title.name || null,
    ownerUserId: title.ownerUserId,
    ownerAccountType: title.ownerAccountType,
    ownerOrganizationId: title.ownerOrganizationId,
  };
}

export function founderOwnershipSnapshot(title: TitleSnapshot, grant: RightsGrant) {
  const declaration = declarationEvidence(grant);
  return {
    version: 1,
    gate: "OWNERSHIP",
    ...titleSnapshot(title),
    declarationReference: declarationReference(grant),
    declarationType: typeof declaration?.type === "string" ? declaration.type : null,
    declarationSource: typeof declaration?.source === "string" ? declaration.source : null,
    declarationRecordedAt: typeof declaration?.recorded_at === "string" ? declaration.recorded_at : null,
  };
}

export function founderLegalScopeSnapshot(title: TitleSnapshot, grant: RightsGrant) {
  const terms = commercialTerms(grant);
  return {
    version: 1,
    gate: "LEGAL_SCOPE",
    ...titleSnapshot(title),
    titleLanguage: title.language || null,
    grantLanguages: strings(grant.languages),
    territories: strings(grant.territories),
    platforms: strings(grant.media),
    exclusivity: grant.exclusivity || null,
    windowStart: iso(grant.window_start),
    windowEnd: iso(grant.window_end),
    exploitationModel: typeof terms?.exploitationModel === "string" ? terms.exploitationModel : null,
    rightsOwnerSharePct: typeof terms?.rightsOwnerSharePct === "number" ? terms.rightsOwnerSharePct : null,
    distributorSharePct: typeof terms?.distributorSharePct === "number" ? terms.distributorSharePct : null,
  };
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, canonical(item)]));
  }
  return value;
}

function sameSnapshot(left: unknown, right: unknown): boolean {
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
}

function sameRightsScope(title: TitleSnapshot, left: RightsGrant, right: RightsGrant): boolean {
  return sameSnapshot(founderLegalScopeSnapshot(title, left), founderLegalScopeSnapshot(title, right));
}

export function evaluateFounderLegalScope(
  title: TitleSnapshot,
  grant: RightsGrant,
  allGrants: RightsGrant[],
  now = Date.now(),
): string[] {
  const blockers: string[] = [];
  const terms = commercialTerms(grant);
  const languages = strings(grant.languages);
  const territories = strings(grant.territories);
  const media = strings(grant.media);
  const start = iso(grant.window_start);
  const end = iso(grant.window_end);
  const startMs = start ? Date.parse(start) : Number.NaN;
  const endMs = end ? Date.parse(end) : Number.NaN;
  const ownerShare = terms?.rightsOwnerSharePct;
  const distributorShare = terms?.distributorSharePct;

  if (grant.status !== "DRAFT") blockers.push("Founder approvals can only be recorded against a DRAFT rights grant.");
  if (!title.language.trim()) blockers.push("The canonical title language is missing.");
  if (languages.length !== 1 || languages[0]?.toLowerCase() !== title.language.trim().toLowerCase()) {
    blockers.push("Grant language must exactly match the canonical film language.");
  }
  if (!territories.length) blockers.push("At least one rights territory must be recorded.");
  if (!media.includes("CRAYONS_LOOP")) blockers.push("The CRAYONS_LOOP platform scope is missing.");
  if (!media.includes("TVOD")) blockers.push("The TVOD exploitation scope is missing.");
  if (!grant.exclusivity) blockers.push("Exclusivity must be explicitly recorded.");
  if (!start || !end || !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs || endMs <= now) {
    blockers.push("A valid, unexpired rights start and end date must be recorded.");
  }
  if (
    typeof ownerShare !== "number" || typeof distributorShare !== "number" ||
    !Number.isFinite(ownerShare) || !Number.isFinite(distributorShare) ||
    ownerShare < 0 || ownerShare > 100 || distributorShare < 0 || distributorShare > 100 ||
    ownerShare + distributorShare !== 100
  ) {
    blockers.push("Rights-owner and distributor revenue shares must be recorded and total 100%.");
  }
  if (terms?.exploitationModel !== "TVOD") blockers.push("The commercial exploitation model must explicitly be TVOD.");

  const conflicting = allGrants.filter((candidate) =>
    candidate.id !== grant.id &&
    ["DRAFT", "VALID"].includes(candidate.status) &&
    !sameRightsScope(title, grant, candidate),
  );
  if (conflicting.length) {
    blockers.push("Conflicting rights-grant records must be reconciled before Gate 2: " +
      conflicting.map((item) => item.id).join(", "));
  }
  return blockers;
}

function toTitleSnapshot(title: {
  id: string;
  name: string;
  language: string;
  ownerUserId: string;
  ownerAccountType: string;
  ownerOrganizationId?: string | null;
}): TitleSnapshot {
  return {
    id: title.id,
    name: title.name,
    language: title.language,
    ownerUserId: title.ownerUserId,
    ownerAccountType: title.ownerAccountType,
    ownerOrganizationId: title.ownerOrganizationId ?? null,
  };
}

async function requireFounder(userId: string) {
  const actor = await requireVerifiedActor(userId);
  if (!actor.emailVerified || actor.internalRole !== "super_admin") {
    throw new Error("Only the authenticated, verified Founder/Super Admin account can record these approvals.");
  }
  return actor;
}

const titleInput = z.object({ titleId: z.string().min(8) });

export const getFounderRightsApprovals = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(titleInput)
  .handler(async ({ context, data }) => {
    const actor = await requireFounder(context.userId);
    const title = await loadTitle(data.titleId);
    if (!title || !canReadTitle(actor, title)) throw new Error("Not found");
    const snapshot = toTitleSnapshot(title);
    const sql = await getSql();
    const grants = await sql.query<RightsGrant>(
      "select id::text, title_id, status, territories, languages, media, window_start, window_end, exclusivity, evidence from bridge_rights_grants where title_id=$1 order by created_at desc",
      [data.titleId],
    );
    const approvals = await sql.query<ApprovalRow>(
      "select id::text, grant_id::text, approval_gate, scope_snapshot, note, approved_by, approved_at from bridge_founder_rights_approvals where title_id=$1 order by approved_at desc, id desc",
      [data.titleId],
    );
    const readinessByGrant: Record<string, {
      ownershipDeclarationFound: boolean;
      ownershipCurrent: boolean;
      legalScopeCurrent: boolean;
      legalScopeBlockers: string[];
    }> = {};
    for (const grant of grants) {
      const grantApprovals = approvals.filter((row) => row.grant_id === grant.id);
      const latestOwnership = grantApprovals.find((row) => row.approval_gate === "OWNERSHIP");
      const latestLegalScope = grantApprovals.find((row) => row.approval_gate === "LEGAL_SCOPE");
      const ownershipSnapshot = founderOwnershipSnapshot(snapshot, grant);
      const legalSnapshot = founderLegalScopeSnapshot(snapshot, grant);
      const legalScopeBlockers = evaluateFounderLegalScope(snapshot, grant, grants);
      readinessByGrant[grant.id] = {
        ownershipDeclarationFound: Boolean(declarationEvidence(grant)),
        ownershipCurrent: Boolean(latestOwnership && latestOwnership.approved_by === actor.userId && sameSnapshot(latestOwnership.scope_snapshot, ownershipSnapshot)),
        legalScopeCurrent: Boolean(latestLegalScope && latestLegalScope.approved_by === actor.userId && sameSnapshot(latestLegalScope.scope_snapshot, legalSnapshot) && legalScopeBlockers.length === 0),
        legalScopeBlockers,
      };
    }
    return {
      approvals: approvals.map((row) => ({
        ...row,
        approved_at: iso(row.approved_at),
      })),
      readinessByGrant,
    };
  });

const recordInput = z.object({
  titleId: z.string().min(8),
  grantId: z.string().uuid(),
  gate: z.enum(["OWNERSHIP", "LEGAL_SCOPE"]),
  note: z.string().trim().min(8).max(2000),
});

export const recordFounderRightsApproval = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(recordInput)
  .handler(async ({ context, data }) => {
    const actor = await requireFounder(context.userId);
    const sql = await getSql();
    return sql.transaction(async (tx: Sql) => {
      const titleRows = await tx.query<{
        id: string;
        name: string;
        language: string;
        owner_user_id: string;
        owner_account_type: string;
        owner_organization_id: string | null;
      }>(
        "select id, name, language, owner_user_id, owner_account_type, owner_organization_id from bridge_titles where id=$1 for update",
        [data.titleId],
      );
      const titleRow = titleRows[0];
      if (!titleRow) throw new Error("Title not found.");
      const title: TitleSnapshot = {
        id: titleRow.id,
        name: titleRow.name,
        language: titleRow.language,
        ownerUserId: titleRow.owner_user_id,
        ownerAccountType: titleRow.owner_account_type,
        ownerOrganizationId: titleRow.owner_organization_id,
      };
      const grantRows = await tx.query<RightsGrant>(
        "select id::text, title_id, status, territories, languages, media, window_start, window_end, exclusivity, evidence from bridge_rights_grants where title_id=$1 order by created_at desc for update",
        [data.titleId],
      );
      const grant = grantRows.find((row) => row.id === data.grantId);
      if (!grant) throw new Error("Rights grant not found for this title.");
      if (grant.status !== "DRAFT") throw new Error("Founder approval is only available for a DRAFT rights grant.");

      let scopeSnapshot: JsonObject;
      if (data.gate === "OWNERSHIP") {
        if (!declarationEvidence(grant)) {
          throw new Error("The existing Founder ownership declaration must be present in this grant's evidence before Gate 1.");
        }
        scopeSnapshot = founderOwnershipSnapshot(title, grant);
      } else {
        const ownershipSnapshot = founderOwnershipSnapshot(title, grant);
        const priorOwnership = await tx.query<{ id: string; approved_by: string }>(
          "select id::text, approved_by from bridge_founder_rights_approvals where title_id=$1 and grant_id=$2 and approval_gate='OWNERSHIP' and scope_snapshot=$3::jsonb order by approved_at desc limit 1",
          [data.titleId, data.grantId, JSON.stringify(ownershipSnapshot)],
        );
        if (!priorOwnership.length) {
          throw new Error("Gate 1 must be recorded by the authenticated Founder before Gate 2.");
        }
        if (priorOwnership[0].approved_by !== actor.userId) {
          throw new Error("Gate 2 must be recorded by the same authenticated Founder account that recorded Gate 1.");
        }
        const blockers = evaluateFounderLegalScope(title, grant, grantRows);
        if (blockers.length) throw new Error(blockers.join(" "));
        scopeSnapshot = founderLegalScopeSnapshot(title, grant);
      }

      const existing = await tx.query<{ id: string; approved_at: string | Date; approved_by: string }>(
        "select id::text, approved_at, approved_by from bridge_founder_rights_approvals where title_id=$1 and grant_id=$2 and approval_gate=$3 and scope_snapshot=$4::jsonb order by approved_at desc limit 1",
        [data.titleId, data.grantId, data.gate, JSON.stringify(scopeSnapshot)],
      );
      if (existing[0]) {
        if (existing[0].approved_by !== actor.userId) {
          throw new Error("This approval snapshot was already recorded by a different Founder account. Both gates must be completed by the same account.");
        }
        return { approvalId: existing[0].id, gate: data.gate, approvedAt: iso(existing[0].approved_at), alreadyRecorded: true };
      }

      const inserted = await tx.query<{ id: string; approved_at: string | Date }>(
        "insert into bridge_founder_rights_approvals(title_id,grant_id,approval_gate,scope_snapshot,note,approved_by) values($1,$2,$3,$4::jsonb,$5,$6) returning id::text, approved_at",
        [data.titleId, data.grantId, data.gate, JSON.stringify(scopeSnapshot), data.note, actor.userId],
      );
      const approval = inserted[0];
      await tx.query(
        "insert into bridge_audit_logs(actor_user_id,action,entity_type,entity_id,metadata) values($1,$2,'bridge_title',$3,$4)",
        [actor.userId, "founder.rights_approval." + data.gate.toLowerCase(), data.titleId, JSON.stringify({
          approvalId: approval.id,
          grantId: data.grantId,
          gate: data.gate,
          scopeSnapshot,
          note: data.note,
          rightsGrantStatusUnchanged: grant.status,
          licenceActivation: "NOT_PERFORMED",
          loopPublication: "NOT_PERFORMED",
        })],
      );
      return { approvalId: approval.id, gate: data.gate, approvedAt: iso(approval.approved_at), alreadyRecorded: false };
    });
  });
