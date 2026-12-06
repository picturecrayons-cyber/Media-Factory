import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listBridgeServiceRequests } from "@/lib/bridge/user-management";

export const Route = createFileRoute("/admin/services")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: ServiceDesk,
});

function ServiceDesk() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => <BridgeShell actor={actor} title="Services Desk"><ServiceDeskBody /></BridgeShell>}
    </RequireBridge>
  );
}

function ServiceDeskBody() {
  const query = useQuery({
    queryKey: ["bridge-super-admin-service-requests"],
    queryFn: () => listBridgeServiceRequests({ data: { limit: 100 } }),
    retry: false,
  });
  const requests = query.data?.requests ?? [];
  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-line bg-surface p-5">
        <h2 className="font-display text-xl font-semibold">Creator & Studio service requests</h2>
        <p className="mt-1 text-sm text-muted">Read-only operational view. Backend automation owns routine execution; explicit human decision checkpoints remain separately permissioned.</p>
        <p className="mt-3 text-sm font-semibold">{query.isPending ? "Loading…" : `${requests.length} service requests`}</p>
      </section>
      {query.isError ? <p role="alert" className="rounded-lg border border-line p-3 text-sm">Service request inventory unavailable: {query.error.message}</p> : null}
      {!query.isPending && !query.isError && requests.length === 0 ? <p className="rounded-lg border border-line p-4 text-sm text-muted">No service requests are currently recorded.</p> : null}
      <div className="space-y-3">
        {requests.map((request) => (
          <article key={request.id} className="rounded-xl border border-line bg-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-semibold">{request.category}</h3>
                <p className="mt-1 text-xs text-muted">{request.requesterName || request.requesterEmail || request.requesterUserId} · {request.requesterAccountType.replaceAll("_", " ")}</p>
                <p className="text-xs text-muted">{request.organizationName || "No organisation linked"} · {request.titleName}</p>
              </div>
              <span className="rounded-full border border-line px-3 py-1 text-xs">{request.status.replaceAll("_", " ")}</span>
            </div>
            <p className="mt-3 whitespace-pre-wrap text-sm text-muted">{request.description}</p>
            <div className="mt-3 grid gap-2 border-t border-line pt-3 text-xs sm:grid-cols-4">
              <p className="text-muted">Assigned team: <strong className="text-fg">{request.assignedTeam}</strong></p>
              <p className="text-muted">Human decision: <strong className="text-fg">{request.decisionRequired ? "Required" : "Not required"}</strong></p>
              <p className="text-muted">Order: <strong className="text-fg">{request.orderStatus || "Not created"}</strong></p>
              <p className="text-muted">Amount: <strong className="text-fg">{request.amountPaise === null ? "—" : `₹${(request.amountPaise / 100).toLocaleString("en-IN")}`}</strong></p>
            </div>
            <p className="mt-2 break-all font-mono text-[10px] text-muted">Request {request.id} · Title {request.titleId}</p>
          </article>
        ))}
      </div>
    </div>
  );
}
