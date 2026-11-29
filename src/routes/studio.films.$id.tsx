import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";

export const Route = createFileRoute("/studio/films/$id")({ component: StudioFilmRoute });

function StudioFilmRoute() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  useEffect(() => {
    void navigate({ to: "/title/$id", params: { id }, replace: true });
  }, [id, navigate]);
  return <RequireBridge allow="studio">{(actor) => <BridgeShell actor={actor} title="Film Workspace"><p className="text-sm text-muted">Opening the canonical Bridge film workspace…</p></BridgeShell>}</RequireBridge>;
}
