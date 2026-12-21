import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { DeskHeader } from "@/components/bridge/ia-clarity";
import { FilmFlowList, ReleasePreflight, useProductionFilms } from "@/components/bridge/admin-desks";
export const Route = createFileRoute("/admin/publishing")({ component: Page });
function Page() {
  return <RequireBridge allow="super_admin">{(actor) => (
    <BridgeShell actor={actor} title="Publishing">
      <DeskHeader desk="Publishing" purpose="Publish to Loop only when rights, legal and QC gates all pass." whoNext="super_admin" />
      <div className="space-y-6"><FilmFlowList /><PublishingBody /></div>
    </BridgeShell>)}</RequireBridge>;
}

function PublishingBody() { const { titles, publications, requests } = useProductionFilms(); return <ReleasePreflight titles={titles} publications={publications} requests={requests} />; }
