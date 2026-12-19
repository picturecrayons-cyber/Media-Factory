import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { DeskHeader } from "@/components/bridge/ia-clarity";
import { TitlePosterGallery } from "@/components/bridge/title-desk";
import { FilmFlowList, useProductionFilms } from "@/components/bridge/admin-desks";
export const Route = createFileRoute("/admin/titles")({ component: Page });
function Page() {
  return <RequireBridge allow="super_admin">{(actor) => (
    <BridgeShell actor={actor} title="Production Titles">
      <DeskHeader desk="Titles" purpose="The production film catalogue. Open a film to work on it." whoNext="super_admin" />
      <div className="space-y-6"><FilmFlowList /><TitlesBody />
</div>
    </BridgeShell>)}</RequireBridge>;
}

function TitlesBody() {
  const { titles, publications, titlesQ, publicationsQ } = useProductionFilms();
  const live = publications.filter((i) => i.publication?.published).length;
  return (
    <section className="space-y-3">
      <p className="text-xs text-muted">{publicationsQ.isPending ? "Loop status loading…" : live + " published on Loop"}</p>
      {titlesQ.isPending ? <p className="text-sm text-muted">Loading production titles…</p> : null}
      {!titlesQ.isPending && !titles.length ? <p className="text-sm text-muted">No production title records returned.</p> : null}
      <TitlePosterGallery titles={titles} />
    </section>
  );
}
