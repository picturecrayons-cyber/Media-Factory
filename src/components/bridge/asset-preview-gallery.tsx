import { useEffect, useState } from "react";
import { requestAssetDownload } from "@/lib/bridge/assets";
import { previewUrlFor } from "@/lib/bridge/preview-url";
import { dedupeAssets } from "@/lib/bridge/clutter-cleanup";

type PreviewAsset = {
  id: string;
  kind: string;
  key?: string | null;
  contentType: string | null;
  byteSize: number | null;
  verified: boolean;
};

function isVideo(asset: PreviewAsset) {
  return ["master", "screener", "trailer"].includes(asset.kind) ||
    Boolean(asset.contentType?.toLowerCase().startsWith("video/"));
}

function isImage(asset: PreviewAsset) {
  return ["poster", "poster_vertical", "poster_horizontal", "thumbnail"].includes(asset.kind) ||
    Boolean(asset.contentType?.toLowerCase().startsWith("image/"));
}

/** Crop focal point by artwork kind so faces/title stay in frame. */
function focalForKind(kind: string) {
  if (kind === "poster_horizontal" || kind === "thumbnail") return "50% 38%";
  if (kind === "poster_vertical" || kind === "poster") return "50% 22%";
  return "50% 50%";
}

const WEB_IMAGE_BYTES = 1024 * 1024;

// Signed preview URLs are reused for the page session: remounting a title
// workspace or gallery must not re-run auth/DB signing for every poster.
const SIGNED_PREVIEW_TTL_MS = 4 * 60 * 1000; // signed URLs expire in 5 min
const signedPreviewCache = new Map<string, { expiresAt: number; pending: Promise<string | null> }>();
function signedPreviewUrl(asset: PreviewAsset): Promise<string | null> {
  const cached = signedPreviewCache.get(asset.id);
  if (cached && cached.expiresAt > Date.now()) return cached.pending;
  const pending = requestAssetDownload({ data: { assetId: asset.id } })
    .then((signed) => signed?.url ? previewUrlFor(signed.url, asset.kind, asset.contentType) : null)
    .catch(() => null);
  signedPreviewCache.set(asset.id, { expiresAt: Date.now() + SIGNED_PREVIEW_TTL_MS, pending });
  void pending.then((url) => { if (!url) signedPreviewCache.delete(asset.id); });
  return pending;
}

/** Vertical slot: vertical artwork only, never thumbnail/horizontal swapped
 * in for speed. Smallest verified web derivative first within orientation. */
function pickPosterAsset(assets: PreviewAsset[]): PreviewAsset | undefined {
  const images = assets.filter(
    (asset) => asset.verified && (asset.kind === "poster_vertical" || asset.kind === "poster"),
  );
  const rank = (asset: PreviewAsset) => {
    const kindRank = ["poster_vertical", "poster"].indexOf(asset.kind);
    const web = asset.byteSize != null && asset.byteSize > 0 && asset.byteSize <= WEB_IMAGE_BYTES;
    return { web, kindRank: kindRank === -1 ? 9 : kindRank, bytes: asset.byteSize ?? Number.MAX_SAFE_INTEGER };
  };
  return [...images].sort((a, b) => {
    const ra = rank(a); const rb = rank(b);
    if (ra.web !== rb.web) return ra.web ? -1 : 1;
    if (ra.kindRank !== rb.kindRank) return ra.kindRank - rb.kindRank;
    return ra.bytes - rb.bytes;
  })[0];
}

function prettySize(bytes: number | null) {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return "Size unavailable";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}


export function AssetPosterSlot({ assets, titleName }: { assets: PreviewAsset[]; titleName?: string }) {
  const poster = pickPosterAsset(assets);
  const [url, setUrl] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setUrl(null);
    setLoaded(false);
    setFailed(false);
    if (!poster) return () => { active = false; };
    const timer = setTimeout(() => { if (active) setFailed(true); }, 15000);
    void signedPreviewUrl(poster)
      .then((signedUrl) => {
        clearTimeout(timer);
        if (active && signedUrl) setUrl(signedUrl);
        else if (active) setFailed(true);
      });
    return () => { active = false; clearTimeout(timer); };
  }, [poster?.id]);

  return (
    <div className="relative aspect-[2/3] overflow-hidden rounded-xl border border-line bg-elevated" aria-busy={Boolean(poster && !loaded && !failed)}>
      {poster && !loaded && !failed ? (
        <div className="absolute inset-0 animate-pulse bg-gradient-to-b from-elevated via-surface to-elevated" role="status" aria-label="Loading poster">
          <span className="absolute inset-x-0 bottom-3 text-center text-[11px] font-medium text-muted">Loading poster…</span>
        </div>
      ) : null}
      {url && !failed ? (
        <img
          src={url}
          alt="Verified vertical poster"
          width={480}
          height={720}
          loading="eager"
          fetchPriority="high"
          decoding="async"
          className={`relative h-full w-full object-contain transition-opacity duration-300 ${loaded ? "opacity-100" : "opacity-0"}`}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
        />
      ) : failed || !poster ? (
        <div className="grid h-full place-items-center bg-gradient-to-b from-elevated to-surface px-4 text-center">
          <div>
            <p className="font-display text-2xl font-semibold text-accent" aria-hidden="true">{(titleName ?? "?").trim().slice(0, 1).toUpperCase() || "?"}</p>
            <p className="mt-1 line-clamp-3 text-xs font-medium text-muted">{titleName ?? (poster ? "Poster unavailable" : "No poster yet")}</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function AssetPreviewGallery({ assets }: { assets: PreviewAsset[] }) {
  const [selected, setSelected] = useState<PreviewAsset | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);

  async function openPreview(asset: PreviewAsset) {
    if (!asset.verified || loadingId) return;
    setSelected(asset);
    setPreviewUrl(null);
    setFailedId(null);
    setLoadingId(asset.id);
    try {
      // Resolve an expiring, server-authorized URL only after the user requests a preview.
      const signedUrl = await signedPreviewUrl(asset);
      if (!signedUrl) throw new Error("Preview URL unavailable");
      setPreviewUrl(signedUrl);
    } catch {
      setFailedId(asset.id);
    } finally {
      setLoadingId(null);
    }
  }

  function closePreview() {
    setSelected(null);
    setPreviewUrl(null);
    setFailedId(null);
    setLoadingId(null);
  }

  const verifiedAssets = assets.filter((asset) => asset.verified && (isImage(asset) || isVideo(asset) || ["censor_certificate", "subtitle"].includes(asset.kind)));
  // Unwanted duplicates hidden, never deleted (same master 3x -> once).
  const { items: mediaAssets, hiddenDuplicates } = dedupeAssets(verifiedAssets);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  useEffect(() => {
    let active = true;
    // Gallery cards never download print originals: only web derivatives
    // become thumbnails. A huge poster card reuses the backdrop derivative.
    const images = mediaAssets.filter(
      (asset) => isImage(asset) && asset.byteSize != null && asset.byteSize <= WEB_IMAGE_BYTES,
    );
    void Promise.all(images.map(async (asset) => {
      const signedUrl = await signedPreviewUrl(asset);
      return signedUrl ? [asset.id, signedUrl] as const : null;
    })).then((entries) => {
      if (active) setThumbs(Object.fromEntries(entries.filter(Boolean) as Array<readonly [string, string]>));
    });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaAssets.map((a) => a.id).join(",")]);
  const backdrop = [...mediaAssets]
    .filter((a) => (a.kind === "thumbnail" || a.kind === "poster_horizontal") && a.byteSize != null && a.byteSize <= WEB_IMAGE_BYTES)
    .sort((a, b) => (a.byteSize ?? 0) - (b.byteSize ?? 0))[0];

  if (!mediaAssets.length) {
    return (
      <section className="mt-4 rounded-2xl border border-line bg-surface p-4" aria-labelledby="asset-preview-heading">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Preview Gallery</p>
        <h3 id="asset-preview-heading" className="mt-1 text-lg font-semibold">Videos and images</h3>
        <p className="mt-2 text-sm text-muted">Verified video and image assets will appear here when available.</p>
      </section>
    );
  }

  return (
    <>
      <section className="mt-4 rounded-2xl border border-line bg-surface p-4" aria-labelledby="asset-preview-heading">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Media</p>
            <h3 id="asset-preview-heading" className="mt-0.5 text-lg font-semibold">Media</h3>
            <p className="mt-1 text-sm text-muted">Secure previews · Verified assets only</p>
          </div>
          <span className="text-xs text-muted">{mediaAssets.length} item{mediaAssets.length === 1 ? "" : "s"}{hiddenDuplicates ? ` · ${hiddenDuplicates} duplicate${hiddenDuplicates === 1 ? "" : "s"} hidden` : ""}</span>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
          {mediaAssets.map((asset) => (
            <article key={asset.id} className="overflow-hidden rounded-xl border border-line bg-elevated/30">
              <button
                type="button"
                onClick={() => void openPreview(asset)}
                disabled={loadingId !== null}
                className="group block w-full text-left disabled:cursor-wait"
                aria-label={`Preview ${asset.kind.replaceAll("_", " ")}`}
              >
                <div className={`relative animate-pulse overflow-hidden bg-black/5 ${asset.kind === "poster_vertical" || asset.kind === "poster" ? "aspect-[2/3]" : isVideo(asset) || asset.kind === "poster_horizontal" || asset.kind === "thumbnail" ? "aspect-video" : "aspect-[4/3]"}`}>
                  {isImage(asset) && thumbs[asset.id] ? (
                    <img src={thumbs[asset.id]} alt="" loading="lazy" decoding="async" width={asset.kind === "poster_vertical" || asset.kind === "poster" ? 480 : 640} height={asset.kind === "poster_vertical" || asset.kind === "poster" ? 720 : 360} style={{ objectPosition: focalForKind(asset.kind) }} className="h-full w-full object-contain" />
                  ) : isVideo(asset) && backdrop && thumbs[backdrop.id] ? (
                    <img src={thumbs[backdrop.id]} alt="" loading="lazy" decoding="async" width={640} height={480} style={{ objectPosition: focalForKind(backdrop.kind) }} className="h-full w-full object-cover opacity-80" />
                  ) : (
                    <div className="grid h-full place-items-center text-2xl text-muted" aria-hidden="true">{isVideo(asset) ? "▶" : isImage(asset) ? "▦" : "▤"}</div>
                  )}
                  {isVideo(asset) ? (
                    <span className="absolute inset-0 grid place-items-center"><span className="grid h-10 w-10 place-items-center rounded-full bg-black/60 text-sm text-white">{loadingId === asset.id ? "…" : "▶"}</span></span>
                  ) : null}
                  <span className="bridge-verified-badge absolute bottom-1.5 right-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold text-white"><span aria-hidden="true">✓</span> Verified</span>
                </div>
                <div className="px-2.5 py-2">
                  <p className="truncate text-xs font-semibold capitalize">{asset.kind.replaceAll("_", " ")}</p>
                  <p className="text-[11px] text-muted">{prettySize(asset.byteSize)}{asset.duplicateCount ? ` · ${asset.duplicateCount} duplicate${asset.duplicateCount === 1 ? "" : "s"} hidden` : ""}</p>
                </div>
              </button>
            </article>
          ))}
        </div>
      </section>

      {selected ? (
        <div
          className="fixed inset-0 z-[100] grid place-items-center bg-black/80 p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="asset-preview-title"
          onKeyDown={(event) => { if (event.key === "Escape") closePreview(); }}
        >
          <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-line p-4">
              <div className="min-w-0">
                <h4 id="asset-preview-title" className="truncate text-base font-semibold capitalize">{selected.kind.replaceAll("_", " ")}</h4>
                <p className="text-xs text-muted">Authorized, time-limited preview</p>
              </div>
              <button type="button" onClick={closePreview} className="rounded-full border border-line px-4 py-2 text-sm font-semibold">
                Close
              </button>
            </div>
            <div className="grid min-h-48 flex-1 place-items-center overflow-auto bg-black p-3 sm:p-6">
              {loadingId === selected.id ? (
                <p className="text-sm text-white" role="status">Loading preview…</p>
              ) : failedId === selected.id ? (
                <div className="text-center text-white">
                  <p className="text-sm font-semibold">Preview unavailable</p>
                  <p className="mt-1 text-xs text-white/70">In-page playback failed. The stored file was not uploaded again.</p>
                  <button type="button" onClick={() => void openPreview(selected)} className="mt-4 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black">
                    Retry preview
                  </button>
                </div>
              ) : previewUrl && isVideo(selected) ? (
                <video
                  key={previewUrl}
                  src={previewUrl}
                  controls
                  autoPlay
                  playsInline
                  preload="auto"
                  poster={backdrop ? thumbs[backdrop.id] : undefined}
                  className="max-h-[75vh] w-full"
                  onError={() => setFailedId(selected.id)}
                  aria-label={`${selected.kind} preview`}
                />
              ) : previewUrl && isImage(selected) ? (
                <img
                  key={previewUrl}
                  src={previewUrl}
                  alt={`${selected.kind.replaceAll("_", " ")} preview`}
                  className="max-h-[75vh] max-w-full object-contain"
                  onError={() => setFailedId(selected.id)}
                />
              ) : previewUrl ? (
                <p className="text-sm text-white">Document stored and verified. Use Download in the package list to open it.</p>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
