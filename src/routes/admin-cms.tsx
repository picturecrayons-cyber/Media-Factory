import { createFileRoute, Navigate } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";

export const Route = createFileRoute("/admin-cms")({ component: LegacyWebsiteCms });

function LegacyWebsiteCms() {
  return (
    <RequireBridge allow="internal">
      {(actor) => actor.internalRole === "admin" || actor.internalRole === "super_admin"
        ? <Navigate to="/cms" search={{ tab: "website" }} />
        : <Navigate to="/" />}
    </RequireBridge>
  );
}
