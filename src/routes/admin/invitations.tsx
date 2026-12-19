import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { DeskHeader } from "@/components/bridge/ia-clarity";
import { InvitationsDesk } from "@/components/bridge/invitations-desk";
export const Route = createFileRoute("/admin/invitations")({ component: Page });
function Page() {
  return <RequireBridge allow="super_admin">{(actor) => (
    <BridgeShell actor={actor} title="Invitations & Mapping">
      <DeskHeader desk="Invitations & Mapping" purpose="Invite Creator, Studio, Buyer, Investor or Cinema Owner; map real titles to approved audiences." whoNext="super_admin" />
      <div className="space-y-6"><InvitationsDesk /></div>
    </BridgeShell>)}</RequireBridge>;
}
