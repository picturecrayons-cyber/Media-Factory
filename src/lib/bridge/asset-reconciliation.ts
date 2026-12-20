/**
 * Assets desk reconciliation (2026-12-20 audit: 192 base assets, 0 versioned,
 * "s3 key" labels, byte_size nulls, verified master unclear).
 *
 * Read-only classification — nothing here marks an asset verified. It names
 * exactly which genuine verification path a row already has (DIT OCI
 * provenance, sealed owner upload, canonical title pointer awaiting the live
 * OCI check at publish) and flags the rows QC will block on, so the desk
 * answers "is there a verified master for this title?" without guessing
 * from a `.verified` substring in a key.
 */
import {
  assetMatchesTitlePointer,
  hasDitProvenance,
  isSealedUploadAsset,
  type ProvenanceAsset,
} from "./asset-provenance.ts";

export type ReconcileAsset = ProvenanceAsset & {
  title_id?: string | null;
  content_type?: string | null;
};

export type ReconcileTitle = {
  id: string;
  name?: string | null;
  status?: string | null;
  master_key?: string | null;
  poster_key?: string | null;
};

export type AssetVerification =
  | "VERIFIED_OCI"
  | "SEALED_UPLOAD"
  | "CANONICAL_POINTER"
  | "ARCHIVED_OR_HELD"
  | "INCOMPLETE"
  | "UNVERIFIED";

export const VERIFICATION_LABELS: Record<AssetVerification, string> = {
  VERIFIED_OCI: "✓ Verified · OCI provenance",
  SEALED_UPLOAD: "✓ Verified · sealed upload",
  CANONICAL_POINTER: "◐ Canonical pointer · live OCI check at publish",
  ARCHIVED_OR_HELD: "⏳ Archived / on hold",
  INCOMPLETE: "✕ Incomplete · size not recorded",
  UNVERIFIED: "○ Not verified",
};

const VIDEO_KINDS = new Set(["master", "trailer", "screener", "streaming_copy", "teaser"]);
const IMAGE_KINDS = new Set(["poster", "poster_vertical", "poster_horizontal", "backdrop", "thumbnail", "artwork"]);

/** Clear MIME/kind mismatches only — a JPEG censor scan is legitimate. */
export function assetKindIssues(asset: ReconcileAsset): string[] {
  const issues: string[] = [];
  const kind = String(asset.kind ?? "").toLowerCase();
  const type = String(asset.content_type ?? "").toLowerCase();
  if (!(Number(asset.byte_size) > 0)) issues.push("byte size not recorded");
  if (type && VIDEO_KINDS.has(kind) && !type.startsWith("video/") && type !== "application/octet-stream") {
    issues.push(`kind ${kind} but content type ${type}`);
  }
  if (type && IMAGE_KINDS.has(kind) && !type.startsWith("image/")) {
    issues.push(`kind ${kind} but content type ${type}`);
  }
  if (type && kind === "subtitles" && !(type.startsWith("text/") || type.includes("ttml") || type.includes("xml"))) {
    issues.push(`kind subtitles but content type ${type}`);
  }
  return issues;
}

export function classifyAsset(
  asset: ReconcileAsset,
  title: ReconcileTitle | undefined,
): AssetVerification {
  if (
    asset.archived_at ||
    asset.legal_hold ||
    asset.commercial_hold ||
    String(asset.storage_business_state ?? "").toUpperCase() === "ABANDONED"
  ) {
    return "ARCHIVED_OR_HELD";
  }
  if (!(Number(asset.byte_size) > 0)) return "INCOMPLETE";
  if (hasDitProvenance(asset)) return "VERIFIED_OCI";
  if (isSealedUploadAsset(asset)) return "SEALED_UPLOAD";
  if (
    title &&
    (assetMatchesTitlePointer(asset, title.master_key) ||
      assetMatchesTitlePointer(asset, title.poster_key))
  ) {
    return "CANONICAL_POINTER";
  }
  return "UNVERIFIED";
}

export type TitleAssetSummary = {
  titleId: string;
  titleName: string;
  assetCount: number;
  master: AssetVerification | "MISSING";
  poster: AssetVerification | "MISSING";
  /** QC gate needs a verified master + verified poster artwork. */
  qcReady: boolean;
  issueCount: number;
  nextStep: string;
};

function bestOf(rows: AssetVerification[]): AssetVerification | "MISSING" {
  const order: AssetVerification[] = [
    "VERIFIED_OCI",
    "SEALED_UPLOAD",
    "CANONICAL_POINTER",
    "UNVERIFIED",
    "INCOMPLETE",
    "ARCHIVED_OR_HELD",
  ];
  for (const state of order) if (rows.includes(state)) return state;
  return "MISSING";
}

export function summarizeTitleAssets(
  titles: ReconcileTitle[],
  assets: ReconcileAsset[],
): TitleAssetSummary[] {
  return titles
    .map((title) => {
      const rows = assets.filter((a) => a.title_id === title.id);
      const classified = rows.map((a) => ({ asset: a, state: classifyAsset(a, title) }));
      const master = bestOf(
        classified.filter((r) => String(r.asset.kind).toLowerCase() === "master").map((r) => r.state),
      );
      const poster = bestOf(
        classified
          .filter((r) => IMAGE_KINDS.has(String(r.asset.kind).toLowerCase()))
          .map((r) => r.state),
      );
      const verified = (s: string) => s === "VERIFIED_OCI" || s === "SEALED_UPLOAD" || s === "CANONICAL_POINTER";
      // Exact enforced QC gate (bridge_require_verified_assets_before_qc):
      // title pointers must be sealed (.verified/) and backed by a matching
      // master / poster|poster_vertical row with recorded size. DIT
      // provenance or horizontal artwork alone does not pass that trigger.
      const gateBacked = (kinds: string[], pointer: string | null | undefined) =>
        Boolean(
          pointer &&
            pointer.includes(".verified/") &&
            rows.some(
              (a) =>
                kinds.includes(String(a.kind).toLowerCase()) &&
                Number(a.byte_size) > 0 &&
                (a.s3_key === pointer || (a.id && a.s3_key && `${a.s3_key}.verified/${a.id}` === pointer)),
            ),
        );
      const qcReady = gateBacked(["master"], title.master_key) && gateBacked(["poster", "poster_vertical"], title.poster_key);
      const issueCount = rows.reduce((n, a) => n + assetKindIssues(a).length, 0);
      const nextStep = qcReady
        ? "Master + poster reconciled — QC gate can pass on assets."
        : verified(master) && verified(poster)
          ? "Assets look verified, but the QC gate needs sealed title pointers (.verified/) backed by master + poster/poster_vertical rows — re-confirm master/poster so the pointers seal."
          : master === "MISSING"
          ? "No master asset recorded for this title — upload the master."
          : !verified(master)
            ? "Master is not verified (no OCI provenance, sealed upload or canonical pointer) — QC will block. Re-upload/confirm the master so it seals, or run DIT ingest."
            : "Poster artwork is not verified — QC will block. Re-upload/confirm the poster.";
      return {
        titleId: title.id,
        titleName: title.name ?? title.id,
        assetCount: rows.length,
        master,
        poster,
        qcReady,
        issueCount,
        nextStep,
      };
    })
    .filter((s) => s.assetCount > 0)
    .sort((a, b) => Number(a.qcReady) - Number(b.qcReady) || b.assetCount - a.assetCount);
}

export function formatBytes(value: unknown): string {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}
