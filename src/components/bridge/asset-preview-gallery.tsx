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

function prettySize(bytes: number | null) {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return "Size unavailable";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}


export function AssetPosterSlot({ assets, titleName }: { assets: PreviewAsset[]; titleName?: string }) {
  const poster = assets.find((asset) =>
    asset.verified && ["poster_vertical", "poster"].includes(asset.kind) && isImage(asset)
  );
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setUrl(null);
    setFailed(false);
    if (!poster) return () => { active = false; };
    const timer = setTimeout(() => { if (active) setFailed(true); }, 8000);
    void requestAssetDownload({ data: { assetId: poster.id } })
      .then((signed) => {
        if (active && signed?.url) setUrl(previewUrlFor(signed.url, poster.kind, poster.contentType));
        else if (active) setFailed(true);
      })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; clearTimeout(timer); };
  }, [poster?.id]);

  return (
    <div className="aspect-[2/3] overflow-hidden rounded-xl border border-line bg-elevated">
      {url && !failed ? (
        <img
          src={url}
          alt="Verified vertical poster"
          width={480}
          height={720}
          decoding="async"
          className="h-full w-full object-contain"
          onError={() => setFailed(true)}
        />
      ) : (
        <div className="grid h-full place-items-center bg-gradient-to-b from-elevated to-surface px-4 text-center">
          <div>
            <p className="font-display text-2xl font-semibold text-accent" aria-hidden="true">{(titleName ?? "?").trim().slice(0, 1).toUpperCase() || "?"}</p>
            <p className="mt-1 line-clamp-3 text-xs font-medium text-muted">{titleName ?? (poster ? "Poster unavailable" : "No poster yet")}</p>
          </div>
        </div>
      )}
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
      const signed = await requestAssetDownload({ data: { assetId: asset.id } });
      if (!signed?.url) throw new Error("Preview URL unavailable");
      setPreviewUrl(previewUrlFor(signed.url, asset.kind, asset.contentType));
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
    const images = mediaAssets.filter((asset) => isImage(asset));
    void Promise.all(images.map(async (asset) => {
      try {
        const signed = await requestAssetDownload({ data: { assetId: asset.id } });
        return signed?.url ? [asset.id, previewUrlFor(signed.url, asset.kind, asset.contentType)] as const : null;
      } catch { return null; }
    })).then((entries) => {
      if (active) setThumbs(Object.fromEntries(entries.filter(Boolean) as Array<readonly [string, string]>));
    });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaAssets.map((a) => a.id).join(",")]);
  const backdrop = mediaAssets.find((a) => a.kind === "thumbnail" || a.kind === "poster_horizontal");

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
                <div className="relative aspect-[4/3] overflow-hidden bg-black/5">
                  {isImage(asset) && thumbs[asset.id] ? (
                    <img src={thumbs[asset.id]} alt="" loading="lazy" decoding="async" width={640} height={480} style={{ objectPosition: focalForKind(asset.kind) }} className="h-full w-full object-cover" />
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
                  playsInline
                  preload="metadata"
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
