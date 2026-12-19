import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listMediaStorageAssets } from "@/lib/bridge/media-storage";

export const Route = createFileRoute("/media-storage/workspace")({ component: MediaStorageWorkspace });

function MediaStorageWorkspace() {
  return (
    <RequireBridge allow="media_storage">
      {(actor) => <BridgeShell actor={actor} title="Media Cloud Storage">
        <StorageBody actor={actor} />
      </BridgeShell>}
    </RequireBridge>
  );
}

function formatBytes(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  return `${(value / 1024 ** index).toFixed(index > 1 ? 2 : 0)} ${units[index]}`;
}

function StorageBody({ actor }: { actor: { accountType: string } }) {
  const assetsQuery = useQuery({
    queryKey: ["media-storage-assets"],
    queryFn: () => listMediaStorageAssets(),
    retry: false,
  });
  const assets = assetsQuery.data?.assets ?? [];
  const totalBytes = assets.reduce((sum, asset) => sum + asset.byteSize, 0);

  return (
    <main className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm text-muted">Authorized media workspace</p>
          <h2 className="font-display text-2xl font-semibold">Media Cloud Storage</h2>
          <p className="mt-1 text-sm text-muted">Verified Bridge asset records visible to this account.</p>
        </div>
        <Link to={actor.accountType === "studio" ? "/studio" : "/creator"} className="rounded-lg border border-line px-3 py-2 text-sm font-semibold hover:border-accent">Back to Dashboard</Link>
      </div>

      <section className="grid gap-3 sm:grid-cols-3" aria-label="Storage summary">
        <article className="rounded-xl border border-line bg-surface p-4">
          <p className="text-sm text-muted">Verified assets</p>
          <p className="mt-1 text-2xl font-semibold">{assetsQuery.isLoading ? "…" : assets.length}</p>
        </article>
        <article className="rounded-xl border border-line bg-surface p-4">
          <p className="text-sm text-muted">Registered media size</p>
          <p className="mt-1 text-2xl font-semibold">{assetsQuery.isLoading ? "…" : formatBytes(totalBytes)}</p>
        </article>
        <article className="rounded-xl border border-line bg-surface p-4">
          <p className="text-sm text-muted">Storage source</p>
          <p className="mt-1 text-lg font-semibold">Bridge records / OCI</p>
        </article>
      </section>

      <section className="rounded-xl border border-line bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold">Media Library</h3>
            <p className="mt-1 text-sm text-muted">Only verified assets belonging to titles you are authorized to access are listed.</p>
          </div>
          {actor.accountType === "studio" ? <Link to="/dit-agent" className="rounded-lg border border-line px-3 py-2 text-sm font-semibold hover:border-accent">Open DIT Agent</Link> : null}
        </div>

        {assetsQuery.isLoading ? <p className="mt-4 text-sm text-muted">Loading authorized media records…</p> : null}
        {assetsQuery.isError ? <p role="alert" className="mt-4 text-sm text-accent">Could not load the authorized media list. Retry after checking the workspace service.</p> : null}
        {!assetsQuery.isLoading && !assetsQuery.isError && assets.length === 0 ? (
          <p className="mt-4 rounded-lg border border-dashed border-line p-4 text-sm text-muted">No verified assets are currently registered for titles accessible to this account.</p>
        ) : null}
        {assets.length > 0 ? (
          <div className="mt-4 divide-y divide-line">
            {assets.map((asset) => (
              <article key={asset.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-medium">{asset.titleName}</p>
                  <p className="mt-1 text-sm text-muted">{asset.kind} · {asset.contentType || "Unknown format"}</p>
                </div>
                <div className="text-right text-sm">
                  <p className="font-semibold">{formatBytes(asset.byteSize)}</p>
                  <p className="text-muted">Verified record</p>
                </div>
              </article>
            ))}
          </div>
        ) : null}
      </section>

      <p className="text-xs text-muted">This listing reads Bridge asset metadata only. It does not expose OCI object keys, browse buckets, create signed download links, or claim account-wide billing/plan usage.</p>
    </main>
  );
}
