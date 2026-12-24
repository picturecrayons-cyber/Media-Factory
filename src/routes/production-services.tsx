import { createFileRoute, Navigate } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { ProductionServicesMarketplace } from "@/components/bridge/production-services-marketplace";

export const Route = createFileRoute("/production-services")({ component: ProductionServicesPage });

function ProductionServicesPage() {
  return (
    <RequireBridge>
      {(actor) => {
        if (actor.internalRole || !["independent_creator", "studio", "buyer"].includes(actor.accountType)) {
          return <Navigate to="/" />;
        }
        return (
          <BridgeShell actor={actor} title="Production Services Marketplace">
            <ProductionServicesMarketplace actor={actor} />
          </BridgeShell>
        );
      }}
    </RequireBridge>
  );
}
