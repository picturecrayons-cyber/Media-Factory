import { useEffect, useState } from "react";
import {
  abortAssetMultipart,
  beginAssetMultipart,
  commitAssetMultipart,
  confirmAssetUpload,
  requestAssetDownload,
  requestAssetReplacement,
} from "@/lib/bridge/assets";
import {
  MULTIPART_MIN_FILE,
  MULTIPART_PART_SIZE,
  partCount,
  partSlice,
} from "@/lib/bridge/multipart-upload";
import { previewUrlFor } from "@/lib/bridge/preview-url";

type PreviewAsset = {
  id: string;
  kind: string;
  contentType: string | null;
  byteSize: number | null;
  verified: boolean;
  fileName?: string;
  checksum?: string | null;
  createdBy?: string | null;
  createdAt?: string;
  storageState?: string | null;
  restoreState?: string | null;
  associationStatus?: string;
  versionNumber?: number;
  supersedesAssetId?: string | null;
  lineageRootAssetId?: string | null;
  replacementReason?: string | null;
  storageKey?: string | null;
  storageProvider?: string | null;
  storageBucket?: string | null;
  storageObjectId?: string | null;
  verifiedObjectKey?: string | null;
  storageVerifiedAt?: string | null;
};

function mediaType(asset: PreviewAsset): "video" | "image" | "pdf" | "subtitle" | "other" {
  const type = asset.contentType?.toLowerCase() ?? "";
  if (type.startsWith("video/") || ["master", "screener", "trailer"].includes(asset.kind)) return "video";
  if (type.startsWith("image/") || ["poster", "poster_vertical", "poster_horizontal", "thumbnail"].includes(asset.kind)) return "image";
  if (type.includes("pdf") || asset.kind === "censor_certificate") return "pdf";
  if (["subtitle", "captions", "closed_caption"].includes(asset.kind) ||
      type.includes("subrip") || type.includes("vtt") || type.includes("text/")) return "subtitle";
  return "other";
}

function prettySize(bytes: number | null) {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return "Size unavailable";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function label(value: string) {
  return value.replaceAll("_", " ");
}

export function AssetPosterSlot({ assets }: { assets: PreviewAsset[] }) {
  const poster = assets.find((asset) =>
    asset.verified && ["poster_vertical", "poster"].includes(asset.kind) && mediaType(asset) === "image"
  );
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setUrl(null);
    setFailed(false);
    if (!poster) return () => { active = false; };
    void requestAssetDownload({ data: { assetId: poster.id } })
      .then((signed) => {
        if (active && signed?.url) setUrl(previewUrlFor(signed.url, poster.kind, poster.contentType));
        else if (active) setFailed(true);
      })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [poster?.id, poster?.kind, poster?.contentType]);

  return (
    <div className="aspect-[2/3] overflow-hidden rounded-xl border border-line bg-elevated">
      {url && !failed ? (
        <img src={url} alt="Verified vertical poster" className="h-full w-full object-contain" onError={() => setFailed(true)} />
      ) : (
        <div className="grid h-full place-items-center px-4 text-center text-xs text-muted">
          {poster && !failed ? "Loading poster preview…" : poster ? "Poster preview unavailable" : "Add vertical poster"}
        </div>
      )}
    </div>
  );
}

export function AssetPreviewGallery({ assets, canReplace = false, hasMore = false, loadingMore = false, onLoadMore, onReplaced }: { assets: PreviewAsset[]; canReplace?: boolean; hasMore?: boolean; loadingMore?: boolean; onLoadMore?: () => void; onReplaced?: () => void }) {
  const [selected, setSelected] = useState<PreviewAsset | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);
  const [replacementTarget, setReplacementTarget] = useState<PreviewAsset | null>(null);
  const [replacementFile, setReplacementFile] = useState<File | null>(null);
  const [replacementReason, setReplacementReason] = useState("");
  const [replacementBusy, setReplacementBusy] = useState(false);
  const [replacementMessage, setReplacementMessage] = useState<string | null>(null);

  async function openPreview(asset: PreviewAsset) {
    if (!asset.verified || loadingId) return;
    setSelected(asset);
    setPreviewUrl(null);
    setFailedId(null);
    setLoadingId(asset.id);
    try {
      // Resolve an expiring, server-authorized URL only after an explicit preview request.
      const signed = await requestAssetDownload({ data: { assetId: asset.id } });
      if (!signed?.url) throw new Error("Preview URL unavailable");
      setPreviewUrl(previewUrlFor(signed.url, asset.kind, asset.contentType));
    } catch {
      setFailedId(asset.id);
    } finally {
      setLoadingId(null);
    }
  }

  async function submitReplacement() {
    if (!replacementTarget || !replacementFile || replacementReason.trim().length < 10 || replacementBusy) return;
    setReplacementBusy(true);
    setReplacementMessage(null);
    try {
      const contentType = replacementFile.type || "application/octet-stream";
      const signed = await requestAssetReplacement({ data: {
        assetId: replacementTarget.id,
        filename: replacementFile.name,
        contentType,
        byteSize: replacementFile.size,
        reason: replacementReason.trim(),
      } });
      // Keep the new pending version selected so an expired/failed upload can be resumed.
      setReplacementTarget({ ...replacementTarget, id: signed.assetId, versionNumber: signed.version });
      onReplaced?.();
      if (replacementFile.size > MULTIPART_MIN_FILE) {
        const started = await beginAssetMultipart({
          data: { assetId: signed.assetId, byteSize: replacementFile.size },
        });
        if (!started.alreadyVerified) {
          try {
            const totalParts = partCount(replacementFile.size, MULTIPART_PART_SIZE);
            for (let part = 1; part <= totalParts; part += 1) {
              const { start, end } = partSlice(replacementFile.size, part, MULTIPART_PART_SIZE);
              const uploaded = await fetch(`${started.partBaseUrl}${part}`, {
                method: "PUT",
                headers: { "Content-Type": contentType },
                body: replacementFile.slice(start, end),
                redirect: "error",
              });
              if (!uploaded.ok) throw new Error(`Multipart part ${part} failed (${uploaded.status})`);
            }
            await commitAssetMultipart({
              data: { assetId: signed.assetId, partBaseUrl: started.partBaseUrl },
            });
          } catch (error) {
            await abortAssetMultipart({
              data: { assetId: signed.assetId, partBaseUrl: started.partBaseUrl },
            }).catch(() => undefined);
            throw error;
          }
        }
      } else {
        const uploaded = await fetch(signed.url, {
          method: "PUT",
          headers: { "Content-Type": contentType },
          body: replacementFile,
          redirect: "error",
        });
        if (!uploaded.ok) throw new Error(`Private storage upload failed (${uploaded.status})`);
      }
      await confirmAssetUpload({ data: { assetId: signed.assetId, expectedByteSize: replacementFile.size } });
      setReplacementMessage(`Version ${signed.version} uploaded and recorded. It has not been promoted or approved.`);
      setReplacementTarget(null);
      setReplacementFile(null);
      setReplacementReason("");
      onReplaced?.();
    } catch (error) {
      setReplacementMessage(error instanceof Error ? error.message : "Replacement upload failed");
    } finally {
      setReplacementBusy(false);
    }
  }

  function closePreview() {
    setSelected(null);
    setPreviewUrl(null);
    setFailedId(null);
    setLoadingId(null);
  }

  const visibleAssets = assets;
  const verifiedCount = visibleAssets.filter((asset) => asset.verified).length;

  return (
    <>
      <section className="mt-6 rounded-2xl border border-line bg-surface p-5 sm:p-6" aria-labelledby="asset-preview-heading">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Title asset register</p>
            <h3 id="asset-preview-heading" className="mt-1 text-xl font-semibold">Files & Preview Gallery</h3>
            <p className="mt-1 text-sm text-muted">Images, video, PDF and subtitle previews use private, time-limited access.</p>
          </div>
          <span className="text-xs text-muted">{visibleAssets.length} listed · {verifiedCount} storage-verified</span>
        </div>

        {!visibleAssets.length ? (
          <p className="mt-4 rounded-xl border border-dashed border-line p-5 text-sm text-muted">
            No verified asset records are available in this register.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[620px] text-left text-sm">
              <thead>
                <tr className="border-b border-line text-xs text-muted">
                  <th className="px-3 py-3 font-semibold">Asset</th>
                  <th className="px-3 py-3 font-semibold">Format</th>
                  <th className="px-3 py-3 font-semibold">Size</th>
                  <th className="px-3 py-3 font-semibold">Provenance / integrity</th>
                  <th className="px-3 py-3 text-right font-semibold">Preview</th>
                </tr>
              </thead>
              <tbody>
                {visibleAssets.map((asset) => {
                  const type = mediaType(asset);
                  return (
                    <tr key={asset.id} className="border-b border-line last:border-0">
                      <td className="px-3 py-3">
                        <p className="font-medium">{asset.fileName || label(asset.kind)}</p>
                        <p className="mt-1 text-xs capitalize text-muted">{label(asset.kind)} · ID {asset.id}</p>
                      </td>
                      <td className="px-3 py-3 text-xs text-muted">{asset.contentType || type.toUpperCase()}</td>
                      <td className="px-3 py-3 text-xs text-muted">{prettySize(asset.byteSize)}</td>
                      <td className="px-3 py-3">
                        <p className="text-xs font-medium">{asset.associationStatus || (asset.verified ? "VERIFIED" : "PENDING")}</p>
                        <p className="mt-1 text-[10px] text-muted">Version {asset.versionNumber || 1}{asset.supersedesAssetId ? ` · replaces ${asset.supersedesAssetId}` : " · original"}</p>
                        {asset.lineageRootAssetId ? <p className="mt-1 text-[10px] text-muted">Lineage root: {asset.lineageRootAssetId}</p> : null}
                        {asset.replacementReason ? <p className="mt-1 text-[10px] text-muted">Replacement reason: {asset.replacementReason}</p> : null}
                        <p className="mt-1 text-[10px] text-muted">Storage: {asset.storageState || "NOT RECORDED"} · Restore: {asset.restoreState || "NOT RECORDED"}</p>
                        <p className="mt-1 text-[10px] text-muted">Uploaded by: {asset.createdBy || "NOT RECORDED"}</p>
                        <p className="mt-1 text-[10px] text-muted">{asset.createdAt ? new Date(asset.createdAt).toLocaleString() : "Timestamp unavailable"}</p>
                        <details className="mt-1 text-[10px] text-muted">
                          <summary className="cursor-pointer">Integrity checksum</summary>
                          <code className="mt-1 block break-all">{asset.checksum || "NOT RECORDED"}</code>
                        </details>
                        {asset.storageKey ? (
                          <details className="mt-1 text-[10px] text-muted">
                            <summary className="cursor-pointer">Storage provenance · Super Admin</summary>
                            <p className="mt-1">Provider: {asset.storageProvider || "NOT RECORDED"} · Bucket: {asset.storageBucket || "NOT RECORDED"}</p>
                            <p className="mt-1">Object ID: {asset.storageObjectId || "NOT RECORDED"}</p>
                            <p className="mt-1">Verified at: {asset.storageVerifiedAt || "NOT RECORDED"}</p>
                            <code className="mt-1 block break-all">Key: {asset.storageKey}</code>
                            {asset.verifiedObjectKey ? <code className="mt-1 block break-all">Verified key: {asset.verifiedObjectKey}</code> : null}
                          </details>
                        ) : null}
                      </td>
                      <td className="px-3 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => void openPreview(asset)}
                          disabled={!asset.verified || loadingId !== null}
                          className="rounded-full border border-line px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          {loadingId === asset.id ? "Opening…" : type === "video" ? "Play" : type === "image" ? "View" : type === "pdf" ? "Open PDF" : type === "subtitle" ? "View text" : "Open file"}
                        </button>
                        {canReplace ? (
                          <button type="button" onClick={() => { setReplacementTarget(asset); setReplacementFile(null); setReplacementReason(""); setReplacementMessage(null); }}
                            className="ml-2 rounded-full border border-line px-3 py-2 text-xs font-semibold">
                            Replace version
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-4 text-xs text-muted">
          Version lineage is append-only. Pending, mismatched and unmapped records remain visible but cannot be previewed; storage keys and detailed OCI identifiers are shown only to Super Admin.
        </p>
        {hasMore ? <div className="mt-4 text-center"><button type="button" disabled={loadingMore} onClick={onLoadMore} className="rounded-full border border-line px-4 py-2 text-xs font-semibold">{loadingMore ? "Loading…" : "Load more assets"}</button></div> : null}
        {replacementTarget ? (
          <div className="mt-5 rounded-xl border border-line bg-elevated p-4">
            <h4 className="font-semibold">Create a new immutable version</h4>
            <p className="mt-1 text-xs text-muted">The existing file and object are retained. A replacement upload does not change the active poster/master pointer or approve QC, Legal, rights, delivery, or publication.</p>
            <label className="mt-3 block text-xs font-medium">Replacement file
              <input type="file" className="mt-1 block w-full text-sm" onChange={(event) => setReplacementFile(event.target.files?.[0] ?? null)} />
            </label>
            <label className="mt-3 block text-xs font-medium">Reason for replacement
              <textarea value={replacementReason} onChange={(event) => setReplacementReason(event.target.value)} minLength={10} maxLength={1000} rows={3} className="mt-1 w-full rounded-lg border border-line bg-surface p-2 text-sm" placeholder="Explain why this version must be replaced" />
            </label>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" disabled={!replacementFile || replacementReason.trim().length < 10 || replacementBusy} onClick={() => void submitReplacement()} className="rounded-full bg-accent px-4 py-2 text-xs font-semibold text-white disabled:opacity-40">{replacementBusy ? "Uploading…" : "Upload new version"}</button>
              <button type="button" disabled={replacementBusy} onClick={() => setReplacementTarget(null)} className="rounded-full border border-line px-4 py-2 text-xs font-semibold">Cancel</button>
            </div>
          </div>
        ) : null}
        {replacementMessage ? <p className="mt-3 text-xs text-muted" role="status">{replacementMessage}</p> : null}
      </section>

      {selected ? (
        <div
          className="fixed inset-0 z-[100] grid place-items-center bg-black/80 p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="asset-preview-title"
          onKeyDown={(event) => { if (event.key === "Escape") closePreview(); }}
        >
          <div className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-line p-4">
              <div className="min-w-0">
                <h4 id="asset-preview-title" className="truncate text-base font-semibold capitalize">{label(selected.kind)}</h4>
                <p className="text-xs text-muted">{prettySize(selected.byteSize)} · {selected.contentType || "Format not recorded"} · Private signed preview</p>
              </div>
              <button type="button" onClick={closePreview} className="rounded-full border border-line px-4 py-2 text-sm font-semibold">Close</button>
            </div>
            <div className="grid min-h-48 flex-1 place-items-center overflow-auto bg-black p-3 sm:p-6">
              {loadingId === selected.id ? (
                <p className="text-sm text-white" role="status">Loading preview…</p>
              ) : failedId === selected.id ? (
                <div className="text-center text-white">
                  <p className="text-sm font-semibold">Preview unavailable</p>
                  <p className="mt-1 text-xs text-white/70">The private preview link could not be opened. The stored file was not changed.</p>
                  <button type="button" onClick={() => void openPreview(selected)} className="mt-4 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black">Retry preview</button>
                </div>
              ) : previewUrl && mediaType(selected) === "video" ? (
                <video key={previewUrl} src={previewUrl} controls playsInline preload="metadata" className="max-h-[78vh] w-full" onError={() => setFailedId(selected.id)} aria-label={`${selected.kind} preview`} />
              ) : previewUrl && mediaType(selected) === "image" ? (
                <img key={previewUrl} src={previewUrl} alt={`${selected.kind} preview`} className="max-h-[78vh] max-w-full object-contain" onError={() => setFailedId(selected.id)} />
              ) : previewUrl && mediaType(selected) === "pdf" ? (
                <iframe key={previewUrl} src={previewUrl} title={`${selected.kind} PDF preview`} className="h-[78vh] w-full rounded bg-white" onError={() => setFailedId(selected.id)} />
              ) : previewUrl && mediaType(selected) === "subtitle" ? (
                <iframe key={previewUrl} src={previewUrl} title={`${selected.kind} subtitle text preview`} className="h-[78vh] w-full rounded bg-white" onError={() => setFailedId(selected.id)} />
              ) : previewUrl ? (
                <div className="text-center text-white">
                  <p className="text-sm">Inline preview is not supported for this file type.</p>
                  <a href={previewUrl} target="_blank" rel="noreferrer" className="mt-3 inline-block underline">Open authorized file in a new tab</a>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
