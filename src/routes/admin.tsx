import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitlePosterGallery } from "@/components/bridge/title-desk";
import { getSuperAdminControlCentre } from "@/lib/bridge/admin-control-centre";
import { listTitles } from "@/lib/bridge/titles";

export const Route = createFileRoute("/admin")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: AdminControlPlane,
});

function AdminControlPlane() {
  return <RequireBridge allow="super_admin">{(actor) => <BridgeShell actor={actor} title="Super Admin Control Centre"><AdminBody /></BridgeShell>}</RequireBridge>;
}

function AdminBody() {
  const snapshot = useQuery({ queryKey: ["super-admin-control-centre"], queryFn: () => getSuperAdminControlCentre(), retry: 1 });
  const titlesQ = useQuery({ queryKey: ["bridge-titles"], queryFn: () => listTitles(), retry: 1 });
  const titles = titlesQ.data?.titles ?? [];
  const data = snapshot.data;

  return (
    <div className="space-y-7">
      <header className="rounded-3xl border border-line bg-surface p-6 sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Crayons Bridge · Private administration</p>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
          <div><h2 className="font-display text-3xl font-semibold">Super Admin Control Centre</h2><p className="mt-2 max-w-3xl text-sm text-muted">One control plane for identity, organizations, submissions, services, finance visibility, integrations and release governance.</p></div>
          <span className="rounded-full border border-amber-500/40 px-3 py-1.5 text-xs font-semibold text-amber-600">Production release controls remain gated</span>
        </div>
        <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Metric label="Team profiles" value={data?.team.length} unavailable={!data?.availability.team} />
          <Metric label="Organizations" value={data?.organizations.length} unavailable={!data?.availability.organizations} />
          <Metric label="Buyer accounts" value={data?.buyers.length} unavailable={!data?.availability.buyers} />
          <Metric label="Owner submissions" value={data?.submissions.length} unavailable={!data?.availability.submissions} />
        </div>
      </header>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Control centre workspaces">
        <Workspace href="/admin/workstations" title="Review & QC Desk" detail="Title intake, QC, rights, assets, delivery and audit" />
        <Workspace href="/internal" title="Team & Distribution" detail="Internal invitations, distribution authorization and audit" />
        <Workspace href="/workspace" title="Title Library" detail="Canonical title records and owner workspaces" />
        <Workspace href="/cms" title="Loop Gateway" detail="Publication readiness and controlled authorization" />
        <Workspace href="/admin-cms" title="Website CMS" detail="Public website content management" />
        <Workspace href="/dashboard" title="Founder Centre" detail="Founder-level operating overview" />
        <Workspace href="/account" title="Account & Security" detail="Signed-in identity and account settings" />
        <Workspace href="/deliveries" title="Delivery Workspace" detail="Delivery status and operational updates" />
      </section>

      {snapshot.isPending ? <p className="text-sm text-muted">Loading Testing-backed administration data…</p> : null}
      {snapshot.isError ? <p role="alert" className="rounded-xl border border-line p-4 text-sm">The administration snapshot is unavailable. No empty or zero-valued data is assumed. Retry after checking the Testing database connection.</p> : null}
      {data ? <>
        <section className="grid gap-4 xl:grid-cols-2">
          <DataPanel title="Team & internal roles" description="Verified profile records. Role changes remain in the existing invitation and access workflow." rows={data.team} columns={[["display_name","Name"],["email","Email"],["account_type","Account"],["internal_role","Internal role"],["email_verified","Email verified"]]} unavailable={!data.availability.team} />
          <DataPanel title="People & organizations" description="Organization records and active membership counts." rows={data.organizations} columns={[["legal_name","Organization"],["organization_type","Type"],["status","Status"],["member_count","Members"]]} unavailable={!data.availability.organizations} />
          <DataPanel title="Buyer accounts" description="Buyer identities. Title access remains governed by explicit grants and publication eligibility." rows={data.buyers} columns={[["display_name","Name"],["email","Email"],["organization_name","Organization"],["email_verified","Verified"]]} unavailable={!data.availability.buyers} />
          <DataPanel title="Owner submission queue" description="Immutable submission packages and current workflow status. No title is advanced from this overview." rows={data.submissions} columns={[["title_id","Title ID"],["owner_user_id","Owner ID"],["submission_status","Status"],["package_version","Package"],["submitted_at","Submitted"]]} unavailable={!data.availability.submissions} />
          <DataPanel title="Story & concept intake" description="Existing concept records and editorial/legal states." rows={data.concepts} columns={[["title_id","Title ID"],["curation_status","Curation"],["editorial_status","Editorial"],["legal_status","Legal"],["payment_status","Payment"]]} unavailable={!data.availability.concepts} />
          <DataPanel title="Services desk" description="Service requests and assignments; operational changes stay in their existing workflow." rows={data.services} columns={[["category","Service"],["status","Status"],["decision_required","Decision"],["assigned_team","Assigned team"],["created_at","Created"]]} unavailable={!data.availability.services} />
        </section>

        <section className="grid gap-4 xl:grid-cols-2">
          <DataPanel title="Internal invitations" description="Pending staff invitations. Manage invitations in the existing Operations desk." rows={data.internalInvites} columns={[["email","Email"],["internal_role","Role"],["expires_at","Expires"],["accepted_at","Accepted"]]} unavailable={!data.availability.internalInvites} />
          <DataPanel title="Studio invitations" description="Organization invitations and membership state." rows={data.studioInvites} columns={[["email","Email"],["membership_role","Role"],["expires_at","Expires"],["accepted_at","Accepted"],["revoked_at","Revoked"]]} unavailable={!data.availability.studioInvites} />
          <DataPanel title="Service orders" description="Order state only; no customer payment or entitlement changes are made here." rows={data.serviceOrders} columns={[["id","Order"],["status","Status"],["amount_paise","Amount (paise)"],["created_at","Created"]]} unavailable={!data.availability.serviceOrders} />
          <DataPanel title="Payment ledger overview" description="Read-only payment status summary. Financial records are not edited in this control centre." rows={data.paymentSummary} columns={[["status","Payment status"],["record_count","Records"],["total_paise","Total (paise)"]]} unavailable={!data.availability.paymentSummary} />
          <DataPanel title="Notification delivery" description="Outbox delivery state and retry visibility; message bodies are intentionally not exposed here." rows={data.notificationSummary} columns={[["status","Delivery status"],["record_count","Messages"],["failed_attempts","Failed attempts"]]} unavailable={!data.availability.notificationSummary} />
          <DataPanel title="Audit ledger" description="Latest persisted administrative events." rows={data.audit} columns={[["action","Action"],["entity_type","Entity"],["entity_id","Record ID"],["actor_user_id","Actor"],["created_at","Time"]]} unavailable={!data.availability.audit} />
        </section>

        <section className="rounded-2xl border border-line bg-surface p-5">
          <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold">Integration readiness</h3><p className="mt-1 text-xs text-muted">Configuration presence only; credentials and secret values are never displayed.</p></div><Link to="/internal" className="text-sm text-accent hover:underline">Operations desk →</Link></div>
          <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{Object.entries(data.integrations).map(([name, ready]) => <div key={name} className="flex items-center justify-between rounded-xl border border-line px-3 py-3"><span className="text-sm capitalize">{name.replaceAll(/([A-Z])/g," $1")}</span><span className={ready ? "text-xs font-semibold text-emerald-600" : "text-xs font-semibold text-amber-600"}>{ready ? "Configured" : "Needs setup"}</span></div>)}</div>
        </section>
      </> : null}

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3"><div><h3 className="font-semibold">Canonical title catalogue</h3><p className="text-xs text-muted">Read-only title overview. Open a title to access its scoped workspace.</p></div><span className="text-xs text-muted">{titlesQ.isPending ? "Loading…" : titlesQ.isError ? "Unavailable" : titles.length + " records"}</span></div>
        {titlesQ.isError ? <p role="alert" className="text-sm text-muted">Title data unavailable. No empty catalogue is inferred.</p> : <TitlePosterGallery titles={titles} />}
      </section>
    </div>
  );
}

function Metric({label,value,unavailable}:{label:string;value?:number;unavailable?:boolean}) {
  return <div className="rounded-xl border border-line bg-elevated/50 p-4"><p className="text-xs text-muted">{label}</p><p className="mt-2 text-2xl font-semibold tabular-nums">{unavailable ? "Unavailable" : value ?? "…"}</p></div>;
}
function Workspace({href,title,detail}:{href:string;title:string;detail:string}) {
  return <Link to={href as never} className="rounded-2xl border border-line bg-surface p-4 transition hover:border-line-strong"><p className="font-semibold">{title}</p><p className="mt-1 text-xs leading-relaxed text-muted">{detail}</p></Link>;
}
function DataPanel({title,description,rows,columns,unavailable}:{title:string;description:string;rows:Record<string,unknown>[];columns:[string,string][];unavailable:boolean}) {
  return <section className="min-w-0 overflow-hidden rounded-2xl border border-line bg-surface"><div className="border-b border-line p-4"><h3 className="font-semibold">{title}</h3><p className="mt-1 text-xs text-muted">{description}</p></div>{unavailable ? <p className="p-4 text-sm text-muted">Data source unavailable in this environment.</p> : !rows.length ? <p className="p-4 text-sm text-muted">No records returned.</p> : <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr className="border-b border-line text-muted">{columns.map(([key,label])=><th key={key} className="whitespace-nowrap px-3 py-2 font-semibold">{label}</th>)}</tr></thead><tbody>{rows.slice(0,12).map((row,index)=><tr key={String(row.id ?? row.title_id ?? row.email ?? index)} className="border-b border-line/70 last:border-0">{columns.map(([key])=><td key={key} className="max-w-56 truncate px-3 py-2">{formatValue(row[key])}</td>)}</tr>)}</tbody></table></div>}</section>;
}
function formatValue(value:unknown):string {
  if (value == null || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}
