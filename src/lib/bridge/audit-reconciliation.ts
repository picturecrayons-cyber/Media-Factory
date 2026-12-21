/** Audit reconciliation safeguards (Abijith 2026-12-20 audit inspection).
 *
 * Persisted audit events existed for rights approvals and buyer-gate
 * certifications, but the Audit desk showed only actor/title IDs — no human
 * identity, role, decision reason, evidence reference, or title/language
 * mapping. An audit row alone must never be read as proof a decision was
 * valid, so release-critical actions now record all of that, and legacy
 * rows missing it are flagged instead of silently trusted.
 */

export type AuditActorLike = {
  displayName?: string | null;
  email?: string | null;
  internalRole?: string | null;
};

export type AuditTitleLike = {
  id: string;
  name?: string | null;
  language?: string | null;
  status?: string | null;
};

export function auditActorMetadata(actor: AuditActorLike): Record<string, unknown> {
  return {
    actor_name: actor.displayName?.trim() || null,
    actor_email: actor.email?.trim() || null,
    actor_role: actor.internalRole ?? null,
  };
}

export function auditTitleMetadata(title: AuditTitleLike): Record<string, unknown> {
  return {
    title_id: title.id,
    title_name: title.name ?? null,
    title_language: title.language ?? null,
    title_status_before: title.status ?? null,
  };
}

/** Release-critical decisions need a recorded reason, not a bare click. */
export function requireDecisionReason(notes: string | undefined | null, actionLabel: string): string {
  const reason = (notes ?? "").trim();
  if (reason.length < 8) {
    throw new Error(`A decision reason (min 8 characters) is required to ${actionLabel} — it is recorded in the audit trail.`);
  }
  return reason;
}

const RELEASE_CRITICAL = /^(rights\.(approve|reject)|buyer_gate\.[a-z]+\.pass|distribution\.authorize_loop|legal\.approve|workflow\.legal\.approve|license\.digital_approved)$/;

export function isReleaseCriticalAction(action: string): boolean {
  return RELEASE_CRITICAL.test(action);
}

export function parseAuditMetadata(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {
      return {};
    }
  }
  return {};
}

export type AuditRowLike = {
  action: string;
  entity_id?: string | null;
  actor_user_id?: string | null;
  actor_name?: string | null;
  actor_email?: string | null;
  actor_role?: string | null;
  title_name?: string | null;
  title_language?: string | null;
  metadata?: unknown;
};

/** What a release-critical audit row is missing before it can be trusted. */
export function auditCompleteness(row: AuditRowLike): string[] {
  if (!isReleaseCriticalAction(row.action)) return [];
  const meta = parseAuditMetadata(row.metadata);
  const missing: string[] = [];
  const actorKnown = row.actor_name || row.actor_email || meta.actor_name || meta.actor_email;
  if (!actorKnown) missing.push("actor identity");
  const reason = [meta.reason, meta.notes, meta.note].find((v) => typeof v === "string") as string | undefined ?? "";
  if (reason.trim().length < 8) missing.push("decision reason");
  const evidence = meta.evidence_refs ?? meta.evidence ?? (meta.grantId || meta.grant_id || meta.agreement_ref ? [meta.grantId ?? meta.grant_id ?? meta.agreement_ref] : undefined);
  const hasEvidence = Array.isArray(evidence)
    ? evidence.length > 0
    : evidence != null && typeof evidence === "object" && Object.keys(evidence as object).length > 0;
  if (!hasEvidence) missing.push("evidence reference");
  if (!row.title_name && !meta.title_name) missing.push("title mapping");
  return missing;
}

export function auditActorLabel(row: AuditRowLike): string {
  const meta = parseAuditMetadata(row.metadata);
  const name = (typeof meta.actor_name === "string" ? meta.actor_name : null) || row.actor_name;
  const email = (typeof meta.actor_email === "string" ? meta.actor_email : null) || row.actor_email;
  const role = (typeof meta.actor_role === "string" ? meta.actor_role : null) || row.actor_role;
  const who = name || email || row.actor_user_id || "unknown actor";
  return role ? `${who} (${role})` : who;
}

export function auditTitleLabel(row: AuditRowLike): string {
  const meta = parseAuditMetadata(row.metadata);
  const name = (typeof meta.title_name === "string" ? meta.title_name : null) || row.title_name;
  const language = (typeof meta.title_language === "string" ? meta.title_language : null) || row.title_language;
  if (!name) return row.entity_id ?? "—";
  return language ? `${name} · ${language}` : name;
}

export function auditReason(row: AuditRowLike): string | null {
  const meta = parseAuditMetadata(row.metadata);
  if (typeof meta.reason === "string" && meta.reason.trim()) return meta.reason;
  if (typeof meta.notes === "string" && meta.notes.trim()) return meta.notes;
  if (typeof meta.note === "string" && meta.note.trim()) return meta.note;
  return null;
}

/** A rights grant only covers a title when its languages include the
 * title's own language — a Malayalam grant never clears a Telugu film. */
export function grantCoversTitleLanguage(grantLanguages: unknown, titleLanguage: string | null | undefined): boolean {
  const wanted = (titleLanguage ?? "").trim().toLowerCase();
  if (!wanted) return false;
  const list = Array.isArray(grantLanguages)
    ? grantLanguages
    : typeof grantLanguages === "string"
      ? (() => { try { const p = JSON.parse(grantLanguages); return Array.isArray(p) ? p : [grantLanguages]; } catch { return [grantLanguages]; } })()
      : [];
  return list.some((l) => typeof l === "string" && [wanted, "all", "*"].includes(l.trim().toLowerCase()));
}
