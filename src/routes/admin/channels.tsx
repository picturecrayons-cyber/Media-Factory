import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { DeskHeader } from "@/components/bridge/ia-clarity";
import { ChannelBoard } from "@/components/bridge/channel-board";\nimport { InvestorDealDesk } from "@/components/bridge/investor-deal-desk";
export const Route = createFileRoute("/admin/channels")({ component: Page });
function Page() {
  return <RequireBridge allow="super_admin">{(actor) => (
    <BridgeShell actor={actor} title="Channels">
      <DeskHeader desk="Channels" purpose="Route each film: Loop public, Buyers private, Investors private. Enquiries return to you here." whoNext="super_admin" />
      <ChannelBoard />\n      <InvestorDealDesk />
    </BridgeShell>)}</RequireBridge>;
}
