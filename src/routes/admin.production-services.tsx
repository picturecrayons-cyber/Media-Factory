import { createFileRoute, Navigate } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { ProductionServicesProviderApprovalDesk } from "@/components/bridge/production-services-provider-approval-desk";

export const Route = createFileRoute("/admin/production-services")({ component: ProductionServicesProviderApprovalsPage });

function ProductionServicesProviderApprovalsPage() {
  return (
    <RequireBridge>
      {(actor) => {
        if (actor.internalRole !== "super_admin") return <Navigate to="/" />;
        return (
          <BridgeShell actor={actor} title="Production Services Provider Approvals">
            <ProductionServicesProviderApprovalDesk actor={actor} />
          </BridgeShell>
        );
      }}
    </RequireBridge>
  );
}
