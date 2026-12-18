import { useQuery } from "@tanstack/react-query";
import type { BridgeActor } from "@/lib/bridge/session";
import type { BridgeTitle } from "@/lib/bridge/types";
import { getTitleWorkflow, getOwnerTitleRightsStatus } from "@/lib/bridge/workflow";
import { getMyTitlePublicationStatus } from "@/lib/bridge/loop-publication";
import { canOperateOnTitle } from "@/lib/bridge/rbac";
import { getTitleRevenue } from "@/lib/bridge/workflow";

function Metric({ label, value }: { label: string; value: string }) {
  return <article className="rounded-xl border border-line bg-elevated/40 p-4"><p className="text-xs text-muted">{label}</p><p className="mt-1 text-base font-semibold tabular-nums">{value}</p></article>;
}
function money(paise: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(paise / 100);
}

export function CreatorProgressSummary({ title, actor }: { title: BridgeTitle; actor: BridgeActor }) {
  const workflow = useQuery({
    queryKey: ["owner-title-progress", title.id, actor.userId],
    queryFn: () => getTitleWorkflow({ data: { titleId: title.id } }),
  });
  const rightsStatus = useQuery({
    queryKey: ["owner-title-rights-status", title.id, actor.userId],
    queryFn: () => getOwnerTitleRightsStatus({ data: { titleId: title.id } }),
  });
  const publication = useQuery({
    queryKey: ["owner-title-publication", title.id, actor.userId],
    queryFn: () => getMyTitlePublicationStatus({ data: { bridgeTitleId: title.id } }),
  });
  const canSeeRevenue = canOperateOnTitle(actor, title, "title.read_own");
  const revenue = useQuery({
    queryKey: ["owner-title-revenue", title.id, actor.userId],
    queryFn: () => getTitleRevenue({ data: { titleId: title.id } }),
    enabled: canSeeRevenue,
  });
  if (workflow.isPending || publication.isPending || rightsStatus.isPending) {
    return <section className="rounded-2xl border border-line bg-surface p-4 text-sm text-muted">Loading title progress…</section>;
  }
  if (workflow.isError || publication.isError || rightsStatus.isError) {
    return <section className="rounded-2xl border border-line bg-surface p-4 text-sm" role="alert">Title progress is temporarily unavailable.</section>;
  }
  const ownerAcceptanceStatus = rightsStatus.data?.ownerAcceptanceStatus ?? "NOT_REQUESTED";
  const pub = publication.data?.publication;
  const receipts = revenue.data?.receipts ?? [];
  const grossPaise = receipts.reduce((sum, receipt) => sum + (receipt.amountPaise ?? 0), 0);
  return (
    <section className="space-y-4 rounded-2xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-lg font-semibold">Your title progress</h2>
        <span className="rounded-full border border-line px-3 py-1 text-xs font-medium">{title.status.replaceAll("_", " ")}</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Metric label="QC review" value={workflow.data?.qc?.status ?? "Pending"} />
        <Metric label="Rights review" value="Bridge review" />
        <Metric label="Owner acceptance" value={ownerAcceptanceStatus === "OWNER_ACCEPTED" ? "Accepted" : ownerAcceptanceStatus === "PENDING_OWNER_ACCEPTANCE" ? "Action needed" : ownerAcceptanceStatus === "NOT_REQUESTED" ? "Not requested" : ownerAcceptanceStatus.replaceAll("_", " ")} />
        <Metric label="Bridge licence" value={rightsStatus.data?.hasActiveBridgeLicense ? "Active" : "Pending"} />
        <Metric label="Loop publication" value={pub?.authorizationStatus ?? "Not authorized"} />
        <Metric label="Release" value={pub?.authorizationStatus ?? "Pending"} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        <div><p className="text-xs text-muted">From → To</p><p className="text-sm font-medium">Your account → Crayons Bridge → Crayons Loop</p></div>
        {revenue.isError ? <p className="text-xs text-muted">Revenue data unavailable</p> :
          revenue.isPending && canSeeRevenue ? <p className="text-xs text-muted">Loading payment summary…</p> :
          canSeeRevenue ? <p className="text-sm font-semibold">{receipts.length} payments · {money(grossPaise)} gross</p> :
          <p className="text-xs text-muted">No financial data available</p>}
      </div>
      <p className="text-xs text-muted">Gross receipts are not confirmed payouts. Settlement is shown only after finance reconciliation.</p>
    </section>
  );
}
