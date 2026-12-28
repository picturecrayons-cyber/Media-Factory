import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listTitles } from "@/lib/bridge/titles";
import { listTitleAssets, requestAssetDownload } from "@/lib/bridge/assets";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/media-storage")({ component: MyStorage });

const LABELS: Record<string, string> = {
  master: "Master", streaming_copy: "Streaming copy", poster: "Poster",
  poster_vertical: "Vertical poster", poster_horizontal: "Horizontal poster",
  thumbnail: "Thumbnail", subtitle: "Subtitle", screener: "Screener",
  technical: "Technical document", censor_certificate: "Censor certificate",
};

function formatBytes(value: number | null) {
  if (!value || value <= 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let amount = value;
  let index = 0;
  while (amount >= 1024 && index < units.length - 1) { amount /= 1024; index += 1; }
  return `${amount.toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

function MyStorage() {
  return <RequireBridge>{(actor) => {
    if (actor.accountType !== "independent_creator" && actor.accountType !== "studio" && !actor.internalRole) {
      return <BridgeShell actor={actor} title="My Storage"><p className="rounded-xl border border-line p-4 text-sm text-muted">Storage is available to creator and studio accounts.</p></BridgeShell>;
    }
    return <StorageWorkspace actor={actor} />;
  }}</RequireBridge>;
}

function StorageWorkspace({ actor }: { actor: BridgeActor }) {
  const titlesQuery = useQuery({ queryKey: ["bridge-storage-titles", actor.userId], queryFn: () => listTitles() });
  const titles = (titlesQuery.data?.titles ?? []).filter((title) => !title.archivedAt);
  const totalAssets = 0;
  return <BridgeShell actor={actor} title={actor.accountType === "studio" ? "Studio Storage" : "My Storage"}>
    <section className="mb-5 rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <h2 className="font-semibold">Your film files</h2>
      <p className="mt-1 text-sm text-muted">Browse verified files stored against your Bridge titles. Upload new title assets from the relevant film workspace.</p>
      <p className="mt-3 text-xs text-muted">Private access · sealed files · title-level permissions</p>
    </section>
    {titlesQuery.isPending ? <p className="text-sm text-muted">Loading your storage…</p> : null}
    {titlesQuery.isError ? <p role="alert" className="rounded-xl border border-line p-4 text-sm">Storage could not be loaded. Refresh and try again.</p> : null}
    {!titlesQuery.isPending && !titlesQuery.isError && titles.length === 0 ? <section className="rounded-xl border border-line p-5"><p className="font-medium">No films in your storage yet</p><p className="mt-1 text-sm text-muted">Submit a finished film to create its secure asset workspace.</p><Link to="/submit-film" className="mt-3 inline-block text-sm font-semibold text-accent underline">Submit finished film</Link></section> : null}
    <div className="space-y-3">{titles.map((title) => <TitleStorage key={title.id} title={title} actor={actor} />)}</div>
  </BridgeShell>;
}

function TitleStorage({ title, actor }: { title: { id: string; name: string; status: string }; actor: BridgeActor }) {
  const [expanded, setExpanded] = useState(false);
  const assetsQuery = useQuery({
    queryKey: ["bridge-storage-assets", title.id, actor.userId],
    queryFn: () => listTitleAssets({ data: { titleId: title.id } }),
    enabled: expanded,
  });
  const download = useMutation({
    mutationFn: (assetId: string) => requestAssetDownload({ data: { assetId } }),
    onSuccess: (result) => { window.location.assign(result.url); },
  });
  const assets = assetsQuery.data?.assets ?? [];
  const used = assets.reduce((sum, asset) => sum + (asset.byteSize ?? 0), 0);
  return <section className="overflow-hidden rounded-2xl border border-line bg-surface">
    <button type="button" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded} className="flex w-full flex-wrap items-center justify-between gap-3 p-4 text-left hover:bg-fg/5">
      <span className="min-w-0"><span className="block truncate text-sm font-semibold">{title.name}</span><span className="mt-1 block text-xs text-muted">{title.status.replaceAll("_", " ")}</span></span>
      <span className="text-right text-xs text-muted">{expanded ? (assetsQuery.isPending ? "Loading…" : `${assets.length} files · ${formatBytes(used)}`) : "View files"} <span aria-hidden="true">{expanded ? "−" : "+"}</span></span>
    </button>
    {expanded ? <div className="border-t border-line p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-muted">Verified title assets</p><Link to="/title/$id" params={{ id: title.id }} className="text-xs font-semibold text-accent underline">Open film workspace to upload</Link></div>
      {assetsQuery.isPending ? <p className="text-sm text-muted">Loading files…</p> : null}
      {assetsQuery.isError ? <p role="alert" className="text-sm text-red-600">Files could not be loaded. Collapse and reopen to retry.</p> : null}
      {assetsQuery.isSuccess && assets.length === 0 ? <p className="text-sm text-muted">No verified files are stored for this film yet.</p> : null}
      {assets.length ? <ul className="divide-y divide-line rounded-lg border border-line">{assets.map((asset) => <li key={asset.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
        <span className="min-w-0"><span className="block text-sm font-medium">{LABELS[asset.kind] ?? asset.kind.replaceAll("_", " ")}</span><span className="block text-xs text-muted">{formatBytes(asset.byteSize)} · {new Date(asset.createdAt).toLocaleDateString()}</span></span>
        <button type="button" disabled={download.isPending} onClick={() => download.mutate(asset.id)} className="rounded-lg border border-line px-3 py-2 text-xs font-semibold disabled:opacity-50">{download.isPending ? "Preparing…" : "Download"}</button>
      </li>)}</ul> : null}
      {download.isError ? <p role="alert" className="mt-2 text-xs text-red-600">{download.error instanceof Error ? download.error.message : "Download could not be prepared."}</p> : null}
    </div> : null}
  </section>;
}
