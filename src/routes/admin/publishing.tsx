import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { DeskHeader } from "@/components/bridge/ia-clarity";
import { ReleasePreflight, useProductionFilms } from "@/components/bridge/admin-desks";
export const Route = createFileRoute("/admin/publishing")({ component: Page });
function Page() {
  return <RequireBridge allow="super_admin">{(actor) => (
    <BridgeShell actor={actor} title="Publishing">
      <DeskHeader desk="Publishing" purpose="Publish to Loop only when rights, legal and QC gates all pass." whoNext="super_admin" />
      <PublishingBody />
    </BridgeShell>)}</RequireBridge>;
}

function PublishingBody() {
  const { titles, publications, requests, titlesQ, publicationsQ, requestsQ } = useProductionFilms();
  const publishedCount = publications.filter((item) => Boolean(item.publication?.published)).length;
  const readyIds = new Set(publications.map((item) => item.id));
  const blockedCount = publications.filter((item) => !item.publication?.published && (!item.ready || item.blockers.length > 0)).length
    + titles.filter((title) => !readyIds.has(title.id) && !publications.some((item) => item.id === title.id && item.publication?.published)).length;
  const loading = titlesQ.isPending || publicationsQ.isPending || requestsQ.isPending;
  const failed = titlesQ.isError || publicationsQ.isError || requestsQ.isError;
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2" aria-label="Publication summary">
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="text-2xl font-semibold tabular-nums">{loading ? "—" : failed ? "Unavailable" : publishedCount}</p>
          <p className="text-xs text-muted">Published on Loop</p>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="text-2xl font-semibold tabular-nums">{loading ? "—" : failed ? "Unavailable" : blockedCount}</p>
          <p className="text-xs text-muted">Blocked by publication gates</p>
        </div>
      </div>
      {failed ? <p role="alert" className="text-sm text-muted">Publication status could not be verified. Actions remain subject to server-side checks.</p> : null}
      <ReleasePreflight titles={titles} publications={publications} requests={requests} />
    </div>
  );
}
