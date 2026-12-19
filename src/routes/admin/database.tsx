import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { DeskHeader } from "@/components/bridge/ia-clarity";
import { MigrationDeskPanel } from "@/components/bridge/migration-desk-panel";
export const Route = createFileRoute("/admin/database")({ component: Page });
function Page() {
  return <RequireBridge allow="super_admin">{(actor) => (
    <BridgeShell actor={actor} title="Database Updates">
      <DeskHeader desk="Database Updates" purpose="Apply registered production updates. The system verifies each one after applying." whoNext="system" />
      <div className="space-y-6"><div id="story-go-live"><MigrationDeskPanel /></div></div>
    </BridgeShell>)}</RequireBridge>;
}
