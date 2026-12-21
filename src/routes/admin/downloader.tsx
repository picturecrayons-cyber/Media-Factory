import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { DeskHeader } from "@/components/bridge/ia-clarity";

const TITLE_URL = "https://filmhub.com/t/igwz-nc8p/jananam-1947-pranayam-thudarunnu";

export const Route = createFileRoute("/admin/downloader")({
  component: Page,
  head: () => ({ meta: [{ title: "StreamVista Downloader" }, { name: "robots", content: "noindex, nofollow" }] }),
});

function Page() {
  const [titleUrl, setTitleUrl] = useState(TITLE_URL);
  const [assetUrl, setAssetUrl] = useState("");
  const [message, setMessage] = useState("");

  const validTitleUrl = (() => {
    try {
      const url = new URL(titleUrl);
      return url.protocol === "https:" && url.hostname === "filmhub.com" && url.pathname.startsWith("/t/");
    } catch {
      return false;
    }
  })();

  // Disabled until approved delivery hosts and server-side authorization are configured.
  // Do not accept arbitrary URLs in the browser or build an arbitrary-fetch path.
  const validAssetUrl = false;

  function openAuthorizedAsset() {
    if (!validAssetUrl) {
      setMessage("Enter a valid HTTPS download URL supplied by your authorized Filmhub account.");
      return;
    }
    window.open(assetUrl, "_blank", "noopener,noreferrer");
    setMessage("Opened the supplied asset link in a new tab. The browser will download it only if Filmhub's response permits downloading.");
  }

  return (
    <RequireBridge allow="super_admin">
      {(actor) => (
        <BridgeShell actor={actor} title="StreamVista Downloader">
          <div className="mx-auto max-w-4xl space-y-6">
            <DeskHeader
              desk="StreamVista Downloader"
              purpose="Authorized media retrieval and file verification for StreamVista."
              whoNext="super_admin"
            />
            <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">First task</p>
                  <h2 className="mt-2 font-display text-xl font-semibold">Jananam: 1947 Pranayam Thudarunnu</h2>
                  <p className="mt-1 text-sm text-muted">Filmhub title page · 104 minutes · Malayalam</p>
                </div>
                <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-300">Asset access pending</span>
              </div>
              <label className="mt-6 block text-sm font-medium" htmlFor="filmhub-title-url">Filmhub title URL</label>
              <input
                id="filmhub-title-url"
                value={titleUrl}
                onChange={(event) => setTitleUrl(event.target.value)}
                className="mt-2 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3 text-sm"
                spellCheck={false}
              />
              <div className="mt-3 flex flex-wrap gap-3">
                <a
                  href={validTitleUrl ? titleUrl : TITLE_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-10 items-center rounded-full border border-line px-4 text-sm font-semibold hover:border-accent"
                >
                  Open Filmhub title page ↗
                </a>
                <span className="self-center text-xs text-muted">Public title details can be viewed; master-file metadata is not exposed on this page.</span>
              </div>
            </section>

            <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
              <h2 className="font-display text-lg font-semibold">Authorized file access</h2>
              <p className="mt-1 text-sm text-muted">Secure download is disabled until the approved Filmhub delivery host, authorization method, and asset metadata are configured server-side. Do not paste account passwords or API secrets here.</p>
              <label className="mt-5 block text-sm font-medium" htmlFor="authorized-asset-url">Authorized download URL</label>
              <input
                id="authorized-asset-url"
                value={assetUrl}
                onChange={(event) => { setAssetUrl(event.target.value); setMessage(""); }}
                placeholder="Awaiting approved delivery handoff"
                className="mt-2 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3 text-sm"
                spellCheck={false}
              />
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={openAuthorizedAsset}
                  disabled={!validAssetUrl}
                  className="inline-flex h-10 items-center rounded-full bg-fg px-5 text-sm font-semibold text-bg disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Download unavailable
                </button>
                <span className="text-xs text-muted">No file is downloaded by this placeholder interface. The authorized connector is not yet configured.</span>
              </div>
              {message ? <p role="status" className="mt-3 text-sm text-muted">{message}</p> : null}
            </section>

            <section className="rounded-2xl border border-line bg-elevated/50 p-5 sm:p-6">
              <h2 className="font-display text-lg font-semibold">File verification</h2>
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                <Status label="File size" value="Not available yet" />
                <Status label="SHA-256" value="Not calculated" />
                <Status label="Mac download" value="Not started" />
              </div>
              <p className="mt-4 text-sm text-muted">
                Automatic size inspection, received-byte verification, and SHA-256 comparison will run through the existing verified DIT ingest workflow after authorized file access is configured.
              </p>
            </section>
            <p className="text-xs text-muted">After a verified handoff, use the existing Studio DIT workflow to register the source manifest and verify separate OCI Primary and Recovery copies. This downloader does not bypass title ownership or Studio membership gates.</p>
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function Status({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-2 text-sm font-semibold">{value}</p>
    </div>
  );
}
