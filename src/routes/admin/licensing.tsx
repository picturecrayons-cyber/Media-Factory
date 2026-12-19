import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { DeskHeader } from "@/components/bridge/ia-clarity";
import { FilmFlowList, OwnerWorkflow, useProductionFilms } from "@/components/bridge/admin-desks";
export const Route = createFileRoute("/admin/licensing")({ component: Page });
function Page() {
  return <RequireBridge allow="super_admin">{(actor) => (
    <BridgeShell actor={actor} title="Licensing">
      <DeskHeader desk="Licensing" purpose="Send the proposal here; the owner signs in their dashboard; it returns here for legal approval." whoNext="super_admin" />
      <div className="space-y-6"><FilmFlowList /><LicensingBody /></div>
    </BridgeShell>)}</RequireBridge>;
}

function LicensingBody() { const { titles } = useProductionFilms(); return <OwnerWorkflow titles={titles} />; }
