import { useEffect, useRef, useState } from "react";
import { getBearerToken } from "@/lib/auth/client";

type PreviewAsset = {
  id: string;
  kind: string;
  contentType: string | null;
  byteSize: number | null;
  verified: boolean;
};


async function fetchPrivateAsset(assetId: string, signal?: AbortSignal): Promise<string> {
  const token = await getBearerToken();
  if (!token) throw new Error("Authentication required");
  const response = await fetch(`/api/bridge/asset?id=${encodeURIComponent(assetId)}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
    credentials: "same-origin",
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw new Error("Asset is not available to this account");
  return URL.createObjectURL(await response.blob());
}

function isVideo(asset: PreviewAsset) {
  return ["master", "screener", "trailer"].includes(asset.kind) ||
    Boolean(asset.contentType?.toLowerCase().startsWith("video/"));
}

function isImage(asset: PreviewAsset) {
  return ["poster", "poster_vertical", "poster_horizontal", "thumbnail"].includes(asset.kind) ||
    Boolean(asset.contentType?.toLowerCase().startsWith("image/"));
}

function prettySize(bytes: number | null) {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return "Size unavailable";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}


export function AssetPosterSlot({ assets }: { assets: PreviewAsset[] }) {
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
    void fetchPrivateAsset(poster.id)
      .then((blobUrl) => {
        if (active) setUrl(blobUrl);
        else URL.revokeObjectURL(blobUrl);
      })
      .catch(() => { if (active) setFailed(true); });
    return () => {
      active = false;
      setUrl((current) => { if (current) URL.revokeObjectURL(current); return null; });
    };
  }, [poster?.id]);

  return (
    <div className="aspect-[2/3] overflow-hidden rounded-xl border border-line bg-elevated">
      {url && !failed ? (
        <img
          src={url}
          alt="Verified vertical poster"
          className="h-full w-full object-contain"
          onError={() => setFailed(true)}
        />
      ) : (
        <div className="grid h-full place-items-center px-4 text-center text-xs text-muted">
          {poster && !failed ? "Loading poster preview…" : poster ? "Poster preview unavailable" : "Add vertical poster"}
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
  const activeRequestRef = useRef<AbortController | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  function clearPreviewUrl() {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
    setPreviewUrl(null);
  }

  useEffect(() => () => {
    activeRequestRef.current?.abort();
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
  }, []);

  async function openPreview(asset: PreviewAsset) {
    if (!asset.verified || loadingId) return;
    activeRequestRef.current?.abort();
    const controller = new AbortController();
    activeRequestRef.current = controller;
    setSelected(asset);
    clearPreviewUrl();
    setFailedId(null);
    setLoadingId(asset.id);
    try {
      // Fetch a same-origin stream with the current session. The browser never
      // receives an OCI PAR, object key, bucket, or namespace. Abort stale reads
      // when the user closes the dialog, selects another asset, or unmounts.
      const blobUrl = await fetchPrivateAsset(asset.id, controller.signal);
      if (controller.signal.aborted || activeRequestRef.current !== controller) {
        URL.revokeObjectURL(blobUrl);
        return;
      }
      previewUrlRef.current = blobUrl;
      setPreviewUrl(blobUrl);
    } catch {
      if (!controller.signal.aborted && activeRequestRef.current === controller) {
        setFailedId(asset.id);
      }
    } finally {
      if (activeRequestRef.current === controller) {
        activeRequestRef.current = null;
        setLoadingId(null);
      }
    }
  }

  function closePreview() {
    activeRequestRef.current?.abort();
    activeRequestRef.current = null;
    setSelected(null);
    clearPreviewUrl();
    setFailedId(null);
    setLoadingId(null);
  }

  const mediaAssets = assets.filter((asset) => asset.verified && (isImage(asset) || isVideo(asset)));

  if (!mediaAssets.length) {
    return (
      <section className="mt-6 rounded-2xl border border-line bg-surface p-5" aria-labelledby="asset-preview-heading">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Preview Gallery</p>
        <h3 id="asset-preview-heading" className="mt-1 text-lg font-semibold">Videos and images</h3>
        <p className="mt-2 text-sm text-muted">Verified video and image assets will appear here when available.</p>
      </section>
    );
  }

  return (
    <>
      <section className="mt-6 rounded-2xl border border-line bg-surface p-5 sm:p-6" aria-labelledby="asset-preview-heading">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Media</p>
            <h3 id="asset-preview-heading" className="mt-1 text-xl font-semibold">Preview Gallery</h3>
            <p className="mt-1 text-sm text-muted">Secure previews · Verified assets only</p>
          </div>
          <span className="text-xs text-muted">{mediaAssets.length} item{mediaAssets.length === 1 ? "" : "s"}</span>
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {mediaAssets.map((asset) => (
            <article key={asset.id} className="overflow-hidden rounded-xl border border-line bg-elevated/30">
              <button
                type="button"
                onClick={() => void openPreview(asset)}
                disabled={loadingId !== null}
                className="group block w-full text-left disabled:cursor-wait"
                aria-label={`Preview ${asset.kind.replaceAll("_", " ")}`}
              >
                <div className={`grid place-items-center bg-black/5 ${isVideo(asset) ? "aspect-video" : "aspect-[4/3]"}`}>
                  <span className="rounded-full border border-line bg-surface px-4 py-2 text-sm font-semibold group-hover:border-accent">
                    {loadingId === asset.id ? "Loading preview…" : isVideo(asset) ? "▶ Play video" : "View image"}
                  </span>
                </div>
                <div className="p-4">
                  <p className="text-sm font-semibold capitalize">{asset.kind.replaceAll("_", " ")}</p>
                  <p className="mt-1 text-xs text-muted">{prettySize(asset.byteSize)} · Storage verified</p>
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
                <p className="text-sm text-white">Preview is not supported for this file type.</p>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
