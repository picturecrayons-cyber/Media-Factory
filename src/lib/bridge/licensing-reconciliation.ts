import { isObviousTestTitle } from "./test-title.ts";

/** Canonical licensing/delivery reconciliation.
 * A LICENSING_READY lifecycle label alone never proves readiness:
 * licensing, publication authorization and playback are separate levels,
 * each checked against canonical title-id records. Missing evidence is
 * BLOCKED, never READY. */

export type ReconciliationState = "VERIFIED" | "BLOCKED" | "TEST_EXCLUDED";

export type LicensingReconciliation = {
  state: ReconciliationState;
  reasons: string[];
};

type Row = Record<string, unknown>;

const LANGUAGE_CODES: Record<string, string> = {
  ml: "malayalam", te: "telugu", ta: "tamil", hi: "hindi", kn: "kannada",
  en: "english", mr: "marathi", bn: "bengali", pa: "punjabi", gu: "gujarati",
};

export function normalizeLanguage(value: unknown): string {
  const v = String(value ?? "").trim().toLowerCase();
  return LANGUAGE_CODES[v] ?? v;
}

export function languageCovered(titleLanguage: unknown, languages: unknown): boolean {
  const wanted = normalizeLanguage(titleLanguage);
  if (!wanted || !Array.isArray(languages)) return false;
  return languages.some((l) => normalizeLanguage(l) === wanted);
}

function activeWindow(row: Row, now: Date): boolean {
  const start = row.window_start ? new Date(row.window_start as string) : null;
  const end = row.window_end ? new Date(row.window_end as string) : null;
  if (!start || !end || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return false;
  return start <= now && end > now;
}

function latest(rows: Row[]): Row | undefined {
  return [...rows].sort((a, b) =>
    String(b.created_at ?? b.reviewed_at ?? "").localeCompare(String(a.created_at ?? a.reviewed_at ?? "")))[0];
}

export function reconcileLicensingTitle(input: {
  title: Row;
  rights: Row[];
  legal: Row[];
  qc: Row[];
  packages: Row[];
  publications: Row[];
  now?: Date;
}): LicensingReconciliation {
  const { title } = input;
  const now = input.now ?? new Date();
  if (isObviousTestTitle(String(title.name ?? "")))
    return { state: "TEST_EXCLUDED", reasons: ["Test/internal title — excluded from the commercial pipeline."] };

  const reasons: string[] = [];
  const rights = input.rights.filter((r) => r.title_id === title.id);
  const validGrants = rights.filter((r) =>
    String(r.status).toUpperCase() === "VALID" &&
    languageCovered(title.language, r.languages) &&
    Array.isArray(r.territories) && r.territories.length > 0 &&
    activeWindow(r, now));
  const validGrant = validGrants[0];
  if (!validGrant)
    reasons.push(`No VALID rights grant covering ${title.language || "the title language"} in an active window.`);

  const legal = latest(input.legal.filter((r) => r.title_id === title.id));
  if (!legal || String(legal.status).toUpperCase() !== "APPROVED")
    reasons.push("Legal approval is not recorded as APPROVED.");

  const qc = latest(input.qc.filter((r) => r.title_id === title.id));
  if (!qc || String(qc.status).toUpperCase() !== "PASSED")
    reasons.push("Latest QC case is not PASSED.");

  // Publication authorization is a separate level: when present and
  // authorized it must reference this canonical title (join key), cover
  // the title language, and be inside its window. Revoked records never
  // authorize anything.
  for (const pub of input.publications.filter((p) => p.bridge_title_id === title.id)) {
    const status = String(pub.authorization_status ?? "").toUpperCase();
    if (status === "REVOKED" || pub.revoked_at) continue;
    if (!["AUTHORIZED", "LIVE", "DELIVERED"].includes(status)) continue;
    if (!languageCovered(title.language, pub.languages))
      reasons.push(`Loop publication authorization languages (${(Array.isArray(pub.languages) ? pub.languages.join(", ") : "") || "none"}) do not cover ${title.language}.`);
    if (!activeWindow(pub, now))
      reasons.push("Loop publication authorization window is missing or not active.");
  }

  for (const pkg of input.packages.filter((p) => p.title_id === title.id)) {
    const readiness = String(pkg.readiness_state ?? "").toUpperCase();
    if (!["AUTHORIZED", "READY", "DELIVERED"].includes(readiness)) continue;
    if (!validGrants.some((g) => g.id === pkg.rights_grant_id))
      reasons.push("Authorized destination package is not tied to the VALID rights grant.");
    if (!pkg.qc_case_id || !pkg.legal_case_id)
      reasons.push("Authorized destination package lacks QC/legal case references.");
  }

  return reasons.length
    ? { state: "BLOCKED", reasons }
    : { state: "VERIFIED", reasons: [] };
}
