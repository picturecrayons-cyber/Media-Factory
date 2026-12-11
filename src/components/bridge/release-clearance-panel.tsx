import type { BridgeActor } from "@/lib/bridge/session";

type ClearanceStatus =
  | "VERIFIED"
  | "RECORDED-UNVERIFIED"
  | "MISSING"
  | "CONFLICT"
  | "BLOCKED"
  | "NOT TESTED";

type Workflow = {
  grants?: Array<{
    id: string;
    status: string;
    territories: string[];
    languages: string[];
    window_start: string;
    window_end: string;
    exclusivity: string;
    evidence?: Array<Record<string, unknown>>;
  }>;
  licenses?: Array<{
    id: string;
    status: string;
    scope: string;
    exclusivity: string;
    revenue_share_percent: number;
    effective_at: string;
    expires_at: string;
    owner_accepted_at: string | null;
    agreement_version: string;
  }>;
  documents?: Array<{
    document_id: string;
    evidence_type: string;
    document_type: string;
    file_name: string;
    status: string;
    verified_at: string | null;
    revoked_at: string | null;
    legal_review_decision: string | null;
    legal_reviewed_at: string | null;
  }>;
  legal?: { status: string; reviewed_at: string | null } | null;
  qc?: {
    status: string;
    reviewed_at?: string;
    reviewer_findings?: Array<{ masterKey?: string | null; posterKey?: string | null }>;
  } | null;
};

type Asset = {
  id: string;
  kind: string;
  byteSize: number | null;
  verified: boolean;
  createdAt: string;
};

type ProductionAsset = {
  id: string;
  category: string;
  fileName: string;
  fileSize: number;
  verifiedSource: boolean;
};

type Publication = {
  authorizationStatus?: string;
  windowStart?: string | null;
  windowEnd?: string | null;
  listed?: boolean;
  published?: boolean;
  loopStatus?: string;
} | null | undefined;

type Title = {
  id: string;
  name: string;
  status: string;
  language: string;
  masterKey: string | null;
  posterKey: string | null;
  updatedAt: string;
};

type Row = {
  label: string;
  status: ClearanceStatus;
  detail: string;
  source: string;
  updatedAt?: string | null;
};

const STATUS_STYLE: Record<ClearanceStatus, string> = {
  VERIFIED: "border-emerald-500/40 text-emerald-700 bg-emerald-500/5",
  "RECORDED-UNVERIFIED": "border-sky-500/40 text-sky-700 bg-sky-500/5",
  MISSING: "border-line text-muted",
  CONFLICT: "border-amber-500/50 text-amber-700 bg-amber-500/5",
  BLOCKED: "border-red-500/40 text-red-700 bg-red-500/5",
  "NOT TESTED": "border-line text-muted",
};

function dateLabel(value?: string | null) {
  if (!value) return "Timestamp not exposed by source";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : "Timestamp unavailable";
}

function EvidenceState({ status }: { status: ClearanceStatus }) {
  return (
    <span className={"inline-flex rounded-full border px-2.5 py-1 text-[10px] font-semibold tracking-wide " + STATUS_STYLE[status]}>
      {status}
    </span>
  );
}

export function ReleaseClearancePanel({
  title,
  actor,
  workflow,
  assets,
  productionAssets,
  publication,
  qcVerified,
}: {
  title: Title;
  actor: BridgeActor;
  workflow?: Workflow;
  assets: Asset[];
  productionAssets: ProductionAsset[];
  publication: Publication;
  qcVerified: boolean;
}) {
  const isOwner = !actor.internalRole &&
    (actor.accountType === "independent_creator" || actor.accountType === "studio");
  const canSeeLegal = actor.internalRole === "super_admin" || actor.internalRole === "legal_reviewer";
  const canSeeQc = actor.internalRole === "super_admin" || actor.internalRole === "qc_reviewer";
  const grants = canSeeLegal ? workflow?.grants ?? [] : [];
  const licenses = canSeeLegal ? workflow?.licenses ?? [] : [];
  const documents = canSeeLegal ? workflow?.documents ?? [] : [];

  const ownershipDocs = documents.filter((item) =>
    ["OWNERSHIP_CHAIN_OF_TITLE", "CHAIN_OF_TITLE"].includes(item.evidence_type.toUpperCase()),
  );
  const agreementDocs = documents.filter((item) =>
    ["EXECUTED_DISTRIBUTION_AGREEMENT", "DISTRIBUTION_AGREEMENT", "AGREEMENT"].includes(item.evidence_type.toUpperCase()),
  );
  const accepted = (items: typeof documents) => items.some((item) =>
    item.legal_review_decision === "ACCEPTED_AS_EVIDENCE" && !item.revoked_at,
  );
  const activeGrants = grants.filter((grant) =>
    grant.status === "VALID" &&
    Boolean(grant.window_start && grant.window_end) &&
    new Date(grant.window_start).getTime() <= Date.now() &&
    new Date(grant.window_end).getTime() > Date.now(),
  );
  const languageMismatchGrants = activeGrants.filter((grant) =>
    !grant.languages.some((language) =>
      language.trim().toLocaleLowerCase() === title.language.trim().toLocaleLowerCase()
    ),
  );
  const conflictingGrants = activeGrants.length > 1 || languageMismatchGrants.length > 0;
  const hasCommercialTerms = grants.some((grant) =>
    Array.isArray(grant.evidence) && grant.evidence.some((entry) =>
      Boolean(entry.commercialTerms && typeof entry.commercialTerms === "object"),
    ),
  );
  const acceptedLicense = licenses.some((license) =>
    ["APPROVED", "AUTHORIZED"].includes(license.status) &&
    Boolean(license.owner_accepted_at) &&
    new Date(license.expires_at).getTime() > Date.now(),
  );

  const rows: Row[] = [
    {
      label: "Ownership chain",
      status: canSeeLegal ? (accepted(ownershipDocs) ? "VERIFIED" : ownershipDocs.length ? "RECORDED-UNVERIFIED" : "MISSING") : "NOT TESTED",
      detail: canSeeLegal ? (ownershipDocs.length ? ownershipDocs.map((item) => item.file_name).join(", ") : "No linked ownership-chain document is recorded.") : "Restricted evidence is not exposed to this role.",
      source: "Bridge title-document links and independent legal evidence review",
      updatedAt: ownershipDocs.map((item) => item.legal_reviewed_at).filter(Boolean).sort().at(-1),
    },
    {
      label: "Executed bilateral agreement",
      status: canSeeLegal ? (accepted(agreementDocs) ? "VERIFIED" : agreementDocs.length ? "RECORDED-UNVERIFIED" : "MISSING") : "NOT TESTED",
      detail: canSeeLegal ? (agreementDocs.length ? agreementDocs.map((item) => item.file_name).join(", ") : "No linked executed-agreement evidence is recorded.") : "Restricted evidence is not exposed to this role.",
      source: "Bridge title-document links and independent legal evidence review",
      updatedAt: agreementDocs.map((item) => item.legal_reviewed_at).filter(Boolean).sort().at(-1),
    },
    {
      label: "Commercial terms / revenue split",
      status: canSeeLegal ? (hasCommercialTerms ? "RECORDED-UNVERIFIED" : "MISSING") : "NOT TESTED",
      detail: canSeeLegal ? (hasCommercialTerms ? "Commercial terms are recorded in a grant; confirm they match the executed agreement." : "No commercial terms are recorded on the visible rights grants.") : "Commercial terms are restricted to authorized roles.",
      source: "Bridge rights-grant evidence",
      updatedAt: null,
    },
    {
      label: "Rights scope and active window",
      status: canSeeLegal ? (languageMismatchGrants.length || conflictingGrants ? "CONFLICT" : activeGrants.length ? "RECORDED-UNVERIFIED" : grants.length ? "BLOCKED" : "MISSING") : "NOT TESTED",
      detail: canSeeLegal ? (
        languageMismatchGrants.length
          ? `Canonical title language is ${title.language}. Active grant language conflict: ${languageMismatchGrants.map((grant) => grant.languages.join(", ") || "language missing").join("; ")}. These grants cannot authorize this title.`
          : grants.length
            ? grants.map((grant) => `${grant.status} · ${(grant.territories ?? []).join(", ") || "territory missing"} · ${(grant.languages ?? []).join(", ") || "language missing"} · ${grant.exclusivity} · ${grant.window_start} – ${grant.window_end}`).join(" | ")
            : "No rights-grant records are visible to this role."
      ) : "Rights scope is not exposed to this role.",
      source: "All visible Bridge rights-grant records",
      updatedAt: null,
    },
    {
      label: "Owner acceptance and title licence",
      status: canSeeLegal ? (acceptedLicense ? "RECORDED-UNVERIFIED" : licenses.length ? "BLOCKED" : "MISSING") : "NOT TESTED",
      detail: canSeeLegal ? (licenses.length ? licenses.map((license) => `${license.status} · ${license.scope} · ${license.exclusivity} · ${license.revenue_share_percent}% · owner accepted: ${license.owner_accepted_at ? "yes" : "no"} · ${license.agreement_version}`).join(" | ") : "No title-licence records are visible.") : "Licence details are restricted to authorized roles.",
      source: "Bridge title-licence records",
      updatedAt: licenses.map((item) => item.owner_accepted_at).filter(Boolean).sort().at(-1),
    },
    {
      label: "Current master and QC",
      status: qcVerified ? "VERIFIED" : workflow?.qc?.status === "PASSED" ? "CONFLICT" : workflow?.qc?.status ? "BLOCKED" : "NOT TESTED",
      detail: qcVerified ? "QC record matches the current master key." : workflow?.qc?.status === "PASSED" ? "QC pass does not match the current master version." : "Current-version QC verification is not established.",
      source: "Bridge QC case and current title master key",
      updatedAt: canSeeQc ? workflow?.qc?.reviewed_at : null,
    },
    {
      label: "Poster / trailer / language subtitles",
      status: assets.length || productionAssets.length ? "RECORDED-UNVERIFIED" : "MISSING",
      detail: assets.length || productionAssets.length
        ? `${assets.length} title asset record(s), ${productionAssets.length} production asset record(s). Asset presence alone does not certify consumer readiness.`
        : "No title or production asset records are visible.",
      source: "Bridge title assets and production asset register",
      updatedAt: assets.map((item) => item.createdAt).filter(Boolean).sort().at(-1),
    },
    {
      label: "Asset-to-title / version mapping",
      status: title.masterKey && title.posterKey ? "RECORDED-UNVERIFIED" : "MISSING",
      detail: title.masterKey && title.posterKey ? "Master and poster references exist; independent package mapping verification is not exposed here." : "Current master or poster reference is missing.",
      source: "Bridge title master/poster references",
      updatedAt: title.updatedAt,
    },
    {
      label: "OCI Primary read-back / Recovery / SHA-256",
      status: "NOT TESTED",
      detail: "This title view does not establish Primary read-back, Recovery copy/read-back or independent SHA-256 parity.",
      source: "Testing-only OCI E2E evidence required",
      updatedAt: null,
    },
    {
      label: "Bridge Loop authorization and destination package",
      status: publication?.authorizationStatus === "AUTHORIZED" || publication?.authorizationStatus === "LIVE"
        ? "RECORDED-UNVERIFIED"
        : publication?.authorizationStatus ? "BLOCKED" : "MISSING",
      detail: publication?.authorizationStatus
        ? `Authorization: ${publication.authorizationStatus}; package/listing: ${publication.loopStatus ?? "not exposed"}.`
        : "No Loop publication authorization record is visible.",
      source: "Bridge Loop publication projection",
      updatedAt: publication?.windowStart ?? null,
    },
    {
      label: "Loop catalogue listing and public playback",
      status: publication?.published && publication?.listed ? "RECORDED-UNVERIFIED" : publication ? "BLOCKED" : "NOT TESTED",
      detail: publication?.published && publication?.listed
        ? "Catalogue listing is recorded; public playback must still be independently checked."
        : "Published/listed state and public playback are not both confirmed.",
      source: "Bridge publication projection; public playback check remains separate",
      updatedAt: null,
    },
  ];

  const blockerCount = rows.filter((row) =>
    ["MISSING", "CONFLICT", "BLOCKED", "NOT TESTED"].includes(row.status),
  ).length;

  return (
    <section aria-labelledby="release-clearance-title" className="space-y-4 rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-accent">Title release control</p>
          <h2 id="release-clearance-title" className="mt-1 font-display text-xl font-semibold">Release Clearance</h2>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted">
            Read-only readiness summary. Evidence, rights, QC and publication decisions remain in their separate authorized workflows.
          </p>
        </div>
        <div className="rounded-xl border border-line px-3 py-2 text-right">
          <p className="text-[10px] uppercase tracking-wide text-muted">Open checks</p>
          <p className="text-xl font-semibold tabular-nums">{blockerCount}</p>
        </div>
      </div>

      <div className="rounded-xl border border-line p-3 text-xs text-muted">
        <strong>{title.name}</strong> · {title.status} · Original language: <strong>{title.language}</strong>
        {isOwner ? " · Owner view: confidential reviewer notes and restricted records are hidden." : ""}
      </div>
      {canSeeLegal && languageMismatchGrants.length ? (
        <div role="alert" className="rounded-xl border border-amber-500/50 bg-amber-500/5 p-4">
          <p className="text-sm font-semibold text-amber-700">Rights-language conflict · publication blocked</p>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            This title is recorded as {title.language}. The active grant language does not match. Do not reuse or approve that grant for this title. Obtain the executed agreement and ownership evidence, then submit a separate title-specific rights proposal for independent review.
          </p>
        </div>
      ) : null}

      <div className="space-y-2">
        {rows.map((row) => (
          <article key={row.label} className="grid gap-2 rounded-xl border border-line p-3 md:grid-cols-[minmax(180px,0.8fr)_auto_minmax(220px,1.6fr)] md:items-start">
            <h3 className="text-sm font-medium">{row.label}</h3>
            <EvidenceState status={row.status} />
            <div className="min-w-0">
              <p className="break-words text-xs leading-relaxed text-muted">{row.detail}</p>
              <p className="mt-1 text-[10px] text-muted">Source: {row.source}</p>
              <p className="text-[10px] text-muted">Last updated: {dateLabel(row.updatedAt)}</p>
            </div>
          </article>
        ))}
      </div>

      <div className="rounded-xl border border-line p-3 text-xs leading-relaxed text-muted">
        This panel cannot approve rights, certify legal evidence, change QC outcomes, authorize Loop publication or enable playback. Missing and unverified evidence remains visible until the responsible workflow records an independently supported result.
      </div>
    </section>
  );
}
