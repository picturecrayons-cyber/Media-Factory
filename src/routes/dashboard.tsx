import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listTitles } from "@/lib/bridge/titles";
import { getDashboardSession } from "@/lib/bridge/session";
import { TitlePosterGallery } from "@/components/bridge/title-desk";
import { listInvestorCentre } from "@/lib/bridge/investor-admin";

export const Route = createFileRoute("/dashboard")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: Dashboard,
});

const PRODUCTION_TITLE_IDS = new Set([
  "cb8c141dc72d727a53a4f35d8851e100",
  "f15e0a5385aaf8365f6ad730de747da0",
  "858f0ec5a11bc9acd2e9c20266541a3a",
]);

const ACTION_GUIDANCE: Record<string, string> = {
  QC_REVIEW: "QC review pending",
  RIGHTS_REVIEW: "Rights review pending",
  LICENSING_READY: "Licensing decision pending",
};

function Dashboard() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => (
        <BridgeShell actor={actor} title="Super Admin">
          <DashboardBody />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function DashboardBody() {
  const dashboardQ = useQuery({
    queryKey: ["bridge-dashboard-session"],
    queryFn: () => getDashboardSession(),
    retry: false,
  });
  const titlesQ = useQuery({
    queryKey: ["bridge-titles"],
    queryFn: () => listTitles(),
    enabled: dashboardQ.isSuccess,
    retry: 1,
  });
  const investorCentreQ = useQuery({
    queryKey: ["bridge-investor-centre"],
    queryFn: () => listInvestorCentre(),
    enabled: dashboardQ.isSuccess,
    retry: false,
  });

  if (dashboardQ.isPending) return <p className="text-sm text-muted">Checking access…</p>;
  if (dashboardQ.isError) return <p role="alert" className="text-sm text-accent">Super Admin access required.</p>;

  const titles = (titlesQ.data?.titles ?? []).filter((title) => PRODUCTION_TITLE_IDS.has(title.id));
  const actionItems = titles.filter((title) => title.status in ACTION_GUIDANCE);
  const liveOrCommercial = titles.filter((title) =>
    ["LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"].includes(title.status),
  );
  const readyToList = titles.filter((title) => title.status === "LICENSING_READY").length;
  const activeDeals = titles.filter((title) =>
    title.status === "LICENSED" || title.status === "IN_NEGOTIATION",
  ).length;
  const licensedValuePaise = titles.reduce(
    (sum, title) =>
      title.status === "LICENSED" || title.status === "DELIVERED"
        ? sum + title.licensingFeePaise
        : sum,
    0,
  );
  const unavailable = titlesQ.isPending || titlesQ.isError;
  const metric = (value: number) => unavailable ? "—" : String(value);
  const money = unavailable ? "—" : `₹${(licensedValuePaise / 100).toLocaleString("en-IN")}`;

  return (
    <div className="space-y-7">
      <section>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">StreamVista OPC PVT LTD · Internal control</p>
        <p className="mt-1 text-sm text-muted">Business · Production · Access · Audit</p>
      </section>

      <section aria-labelledby="attention-title" className="rounded-sm border border-line">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-4">
          <h2 id="attention-title" className="font-display text-xl font-semibold">Needs attention</h2>
          <p className="text-sm font-semibold">{titlesQ.isPending || titlesQ.isError ? "—" : `${actionItems.length} pending`}</p>
        </div>
        {titlesQ.isPending ? (
          <p className="px-4 py-5 text-sm text-muted">Loading review queue…</p>
        ) : titlesQ.isError ? (
          <p role="alert" className="px-4 py-5 text-sm text-accent">Review queue unavailable. No zero count is assumed.</p>
        ) : actionItems.length ? (
          <ul className="divide-y divide-line">
            {actionItems.map((title) => (
              <li key={title.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="font-medium">{title.name}</p>
                  <p className="mt-1 text-xs text-muted">{ACTION_GUIDANCE[title.status]} · {title.status.replaceAll("_", " ").toLowerCase()}</p>
                </div>
                <Link to="/title/$id" params={{ id: title.id }} className="shrink-0 text-sm font-semibold text-accent hover:underline">
                  Review title →
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-4 py-5 text-sm text-muted">No decision is waiting for these three production titles.</p>
        )}
      </section>

      <section aria-labelledby="business-title" className="space-y-3">
        <h2 id="business-title" className="font-display text-xl font-semibold">Business</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Stat label="Recorded licensed value*" value={money} />
          <Stat label="Live / commercial titles" value={metric(liveOrCommercial.length)} />
          <Stat label="Licensing decisions" value={metric(readyToList)} />
          <Stat label="Licensed / negotiating" value={metric(activeDeals)} />
        </div>
        <p className="text-xs text-muted">*Recorded title fees only; not cash received, settlements or accounting.</p>
      </section>

      <section aria-labelledby="investor-centre-title" className="space-y-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Finance · restricted control</p>
          <h2 id="investor-centre-title" className="font-display text-xl font-semibold">Investor Centre</h2>
          <p className="mt-1 text-sm text-muted">Read-only verified participation records. Financial changes and investor onboarding are not enabled here.</p>
        </div>
        {investorCentreQ.isPending ? <p className="text-sm text-muted">Loading investor records…</p> : null}
        {investorCentreQ.isError ? <p role="alert" className="border border-line p-4 text-sm text-accent">Investor data unavailable. No zero balance or empty portfolio is inferred.</p> : null}
        {!investorCentreQ.isPending && !investorCentreQ.isError ? (
          <div className="overflow-x-auto rounded-sm border border-line">
            <div className="border-b border-line px-4 py-3">
              <h3 className="font-semibold">Investor participation ledger</h3>
              <p className="text-xs text-muted">Only recorded values are displayed; missing amounts remain marked as not recorded.</p>
            </div>
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="border-b border-line text-xs uppercase tracking-wider text-muted"><tr><th className="px-3 py-3">Investor</th><th className="px-3 py-3">Title</th><th className="px-3 py-3">Reference</th><th className="px-3 py-3">Capital</th><th className="px-3 py-3">Participation</th><th className="px-3 py-3">Account link</th></tr></thead>
              <tbody className="divide-y divide-line">
                {(investorCentreQ.data?.records ?? []).map((row) => <tr key={row.id}>
                  <td className="px-3 py-3">{row.linkedProfileName ?? row.investorName}</td>
                  <td className="px-3 py-3">{row.titleName}</td>
                  <td className="px-3 py-3">{row.investmentReference ?? "—"}</td>
                  <td className="px-3 py-3">{row.investedAmountPaise == null ? "Not recorded" : `₹${(Number(row.investedAmountPaise) / 100).toLocaleString("en-IN")}`}</td>
                  <td className="px-3 py-3">{row.participationPercent == null ? "Not recorded" : `${Number(row.participationPercent).toFixed(2)}%`}</td>
                  <td className="px-3 py-3">{row.investorUserId ? "Linked" : "Unlinked"}</td>
                </tr>)}
                {!(investorCentreQ.data?.records.length) ? <tr><td colSpan={6} className="px-3 py-8 text-center text-muted">No investor participation records are currently recorded.</td></tr> : null}
              </tbody>
            </table>
          </div>
        ) : null}
        <p className="text-xs text-muted">Individual investor return statements are not available from the current title-level settlement ledger. No aggregate payable is presented as an investor-specific return.</p>
      </section>

      <section aria-labelledby="portfolio-title" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 id="portfolio-title" className="font-display text-xl font-semibold">Production portfolio</h2>
          <span className="text-xs text-muted">{unavailable ? "—" : `${titles.length} titles`}</span>
        </div>
        {titlesQ.isError ? (
          <p role="alert" className="text-sm text-accent">Production catalog unavailable.</p>
        ) : titlesQ.isPending ? (
          <p className="py-4 text-sm text-muted">Loading production gallery…</p>
        ) : (
          <TitlePosterGallery titles={titles} />
        )}
      </section>

      <section aria-labelledby="control-title" className="space-y-3">
        <h2 id="control-title" className="font-display text-xl font-semibold">Control & network</h2>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <Command to="/admin/workstations" title="Submissions & approvals" />
          <Command to="/cms?tab=ingest" title="Direct ingest / Create Title" />
          <Command to="/cms?tab=licensing" title="Licensing control" />
          <Command to="/cms?tab=publishing" title="Publishing control" />
          <Command to="/buyer" title="Business & buyer network" />
          <Command to="/deliveries" title="Delivery operations" />
          <Command to="/internal" title="People, roles & access" />
          <Command to="/admin-cms" title="Website control" />
          <Command to="/workspace" title="Full title workspace" />
        </div>
      </section>
    </div>
  );
}

function Command({ to, title }: { to: string; title: string }) {
  return (
    <Link to={to} className="flex min-h-14 items-center justify-between gap-3 border border-line px-4 py-3 font-medium hover:border-accent">
      <span>{title}</span><span aria-hidden="true" className="text-accent">→</span>
    </Link>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="border border-line px-4 py-3">
      <p className="text-xs uppercase tracking-widest text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}
