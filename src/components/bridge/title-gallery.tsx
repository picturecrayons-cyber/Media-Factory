import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import type { BridgeTitle } from "@/lib/bridge/types";
import { listTitleAssets } from "@/lib/bridge/assets";
import { AssetPosterSlot } from "@/components/bridge/asset-preview-gallery";
import { StatusChip } from "@/components/bridge/status-rail";
import { TitleServiceSuggestions } from "@/components/bridge/title-service-suggestions";

function TitleCard({ title }: { title: BridgeTitle }) {
  const assetsQ = useQuery({
    queryKey: ["bridge-title-assets", title.id],
    queryFn: () => listTitleAssets({ data: { titleId: title.id } }),
    staleTime: 60_000,
    retry: 1,
  });
  const assets = assetsQ.data?.assets ?? [];
  return (
    <article className="overflow-hidden rounded-2xl border border-line bg-surface transition hover:border-accent">
      <Link to="/title/$id" params={{ id: title.id }} className="block">
        <div className="grid grid-cols-[104px_minmax(0,1fr)] gap-4 p-3 sm:grid-cols-[120px_minmax(0,1fr)] sm:p-4">
          <AssetPosterSlot assets={assets} />
          <div className="min-w-0 py-1">
            <div className="flex flex-wrap items-center gap-2">
              <StatusChip status={title.status} />
              <span className="text-[11px] text-muted">{title.contentType}</span>
            </div>
            <h3 className="mt-2 line-clamp-2 font-display text-lg font-semibold">{title.name}</h3>
            <p className="mt-1 text-xs text-muted">{title.language}{title.year ? ` · ${title.year}` : ""}{title.runtimeMinutes ? ` · ${title.runtimeMinutes} min` : ""}</p>
            <p className="mt-3 text-sm font-semibold text-accent">Open workspace →</p>
          </div>
        </div>
      </Link>
      <div className="flex items-center justify-between border-t border-line px-4 py-2 text-xs text-muted">
        <span>{assetsQ.isError ? "Asset status unavailable" : assetsQ.isPending ? "Checking assets…" : `${assets.length} stored file(s)`}</span>
        <span>Updated {new Date(title.updatedAt).toLocaleDateString("en-IN")}</span>
      </div>
      <TitleServiceSuggestions titleId={title.id} />
    </article>
  );
}

export function TitleGallery({ titles, empty }: { titles: BridgeTitle[]; empty: string }) {
  if (!titles.length) return <div className="rounded-2xl border border-dashed border-line p-8 text-center"><p className="font-medium">No titles yet</p><p className="mt-1 text-sm text-muted">{empty}</p></div>;
  return <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{titles.map((title) => <TitleCard key={title.id} title={title} />)}</div>;
}
