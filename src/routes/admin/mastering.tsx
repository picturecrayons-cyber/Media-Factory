import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { DeskHeader } from "@/components/bridge/ia-clarity";
import { MasteringDesk } from "@/components/bridge/mastering-desk";

export const Route = createFileRoute("/admin/mastering")({ component: Page });

function Page() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => (
        <BridgeShell actor={actor} title="Mastering">
          <DeskHeader
            desk="Mastering"
            purpose="Internal free tool: make the smaller streaming copy from each master so Loop playback is smooth on low internet. 0 cost, no paid service."
            whoNext="super_admin"
          />
          <MasteringDesk />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}
