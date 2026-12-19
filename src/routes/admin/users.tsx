import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { DeskHeader } from "@/components/bridge/ia-clarity";
import { OrganizationVerificationQueue } from "@/components/bridge/organization-verification-queue";
import { PaidPlanDesk } from "@/components/bridge/paid-plan-desk";
export const Route = createFileRoute("/admin/users")({ component: Page });
function Page() {
  return <RequireBridge allow="super_admin">{(actor) => (
    <BridgeShell actor={actor} title="Users & Access">
      <DeskHeader desk="Users & Access" purpose="Verify organisation documents here; internal roles and permissions live in the internal desk." whoNext="super_admin" />
      <div className="space-y-6"><PaidPlanDesk /><div id="organisation-verification"><OrganizationVerificationQueue /></div>
        <a href="/internal" className="flex min-h-20 flex-col justify-center rounded-xl border border-line bg-surface px-4 py-3 hover:border-line-strong">
          <span className="font-semibold">Internal users & roles →</span>
          <span className="mt-1 text-xs text-muted">Internal users · Roles · Permissions</span>
        </a></div>
    </BridgeShell>)}</RequireBridge>;
}
