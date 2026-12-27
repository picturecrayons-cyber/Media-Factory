import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { NotificationsPanel } from "@/components/bridge/notifications-panel";
import { IntelligentAutomationPanel } from "@/components/bridge/intelligent-automation-panel";
import { SalesCommand } from "@/components/bridge/sales-command";
import { MoreSection } from "@/components/bridge/ia-clarity";
import { useProductionFilms } from "@/components/bridge/admin-desks";

export const Route = createFileRoute("/dashboard")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: Dashboard,
});

/**
 * Super Admin home = Sales Command first (founder 2026-12-27): money,
 * pipeline and today's revenue actions on one screen. Automation,
 * notifications stay below, collapsed; desks live under Do next — problem
 * solving is one tap away, not scattered across the front.
 */
function Dashboard() {
  const { titles, publications } = useProductionFilms();
  return (
    <RequireBridge allow="super_admin">
      {(actor) => (
        <BridgeShell actor={actor} title="Sales Command">
          <div className="bridge-dashboard mx-auto max-w-6xl space-y-5">
            <SalesCommand titles={titles} publications={publications} />
            <MoreSection title="Automation & notifications" hint="Bulk safe steps and the internal inbox — open only when needed.">
              <div className="space-y-5">
                <IntelligentAutomationPanel titles={titles} publications={publications} />
                <NotificationsPanel actor={actor} />
              </div>
            </MoreSection>
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

