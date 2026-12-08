import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listTitles } from "@/lib/bridge/titles";
import { getDashboardSession } from "@/lib/bridge/session";
import { getFounderBusinessOverview } from "@/lib/bridge/founder-dashboard";
import { TitlePosterGallery } from "@/components/bridge/title-desk";

export const Route = createFileRoute("/dashboard")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: Dashboard,
});

const ACTION_GUIDANCE: Record<string, string> = {
  QC_REVIEW: "QC review pending",
  RIGHTS_REVIEW: "Rights review pending",
  LICENSING_READY: "Licensing decision pending",
};

function Dashboard() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => (
        <BridgeShell actor={actor} title="Founder Control Centre">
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
  const overviewQ = useQuery({
    queryKey: ["bridge-founder-business-overview"],
    queryFn: () => getFounderBusinessOverview(),
    enabled: dashboardQ.isSuccess,
    retry: 1,
  });
  const titlesQ = useQuery({
    queryKey: ["bridge-titles"],
    queryFn: () => listTitles(),
    enabled: dashboardQ.isSuccess,
    retry: 1,
  });

  if (dashboardQ.isPending) return <p className="text-sm text-muted">Checking access…</p>;
  if (dashboardQ.isError) return <p role="alert" className="text-sm text-accent">Super Admin access required.</p>;

  const titles = (titlesQ.data?.titles ?? []);
  const overview = overviewQ.data;
  const actionItems = titles.filter((title) => title.status in ACTION_GUIDANCE);
  const unavailable = titlesQ.isPending || titlesQ.isError;
  const overviewUnavailable = overviewQ.isPending || overviewQ.isError;
  const countText = (value: number | undefined) => overviewUnavailable || value === undefined ? "—" : value.toLocaleString("en-IN");
  const rupees = (paise: number | undefined) => overviewUnavailable || paise === undefined ? "—" : `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

  return (
    <div className="space-y-7">
      <section>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">CRAYONS PICTURES · Founder / Global Business Control</p>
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
          <p className="px-4 py-5 text-sm text-muted">No decision is currently waiting in the returned catalogue.</p>
        )}
      </section>

      <section aria-labelledby="business-title" className="space-y-3">
        <h2 id="business-title" className="font-display text-xl font-semibold">Business overview · Production data</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Stat label="Verified payment receipts" value={rupees(overview?.finance.verifiedReceiptsPaise)} />
          <Stat label="Settled revenue" value={rupees(overview?.finance.settlementRevenuePaise)} />
          <Stat label="Bridge title records" value={countText(overview?.titles.total)} />
          <Stat label="Registered users" value={countText(overview?.users.total)} />
          <Stat label="Creator accounts" value={countText(overview?.users.byAccountType.independent_creator)} />
          <Stat label="Studio accounts" value={countText(overview?.users.byAccountType.studio)} />
          <Stat label="Buyer accounts" value={countText(overview?.users.byAccountType.buyer)} />
          <Stat label="Investor accounts" value={countText(overview?.users.byAccountType.investor)} />
          <Stat label="Internal staff" value={countText(overview?.users.internalStaff)} />
          <Stat label="Studios / organizations" value={countText(overview?.users.organizations)} />
          <Stat label="Buyer prospects" value={countText(overview?.marketplace.buyerProspects)} />
          <Stat label="Commercial deals" value={countText(overview?.deals.total)} />
          <Stat label="Loop TVOD orders" value={countText(overview?.loop.tvodOrders)} />
        </div>
        {overviewQ.isError ? <p role="alert" className="text-xs text-accent">Production business aggregates unavailable. No zero values are assumed.</p> : <p className="text-xs text-muted">Source: Production payment, settlement, profile, title, marketplace and Loop ledgers. Amounts are in INR.</p>}
      </section>


      <section aria-labelledby="operations-title" className="space-y-3">
        <h2 id="operations-title" className="font-display text-xl font-semibold">Business operations</h2>
        {overviewQ.isError ? (
          <p role="alert" className="text-sm text-accent">Production operational data unavailable.</p>
        ) : overviewQ.isPending ? (
          <p className="text-sm text-muted">Loading Production business ledgers…</p>
        ) : overview ? (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            <StatusPanel title="Rights & Legal" rows={[
              ["Rights grants", overview.rights.grants],
              ["Legal cases", overview.rights.legalCases],
              ["Pending legal", overview.rights.legalByStatus.PENDING ?? 0],
              ["Approved legal", overview.rights.legalByStatus.APPROVED ?? 0],
              ["Evidence reviews", overview.rights.evidenceReviews],
            ]} />
            <StatusPanel title="QC & Delivery" rows={[
              ["QC cases", overview.qc.cases],
              ["QC passed", overview.qc.byStatus.PASSED ?? 0],
              ["QC failed", overview.qc.byStatus.FAILED ?? 0],
              ["Loop publications", overview.loop.publications],
              ["Approved delivery jobs", overview.delivery.jobsByStatus.approved ?? 0],
            ]} />
            <StatusPanel title="Finance" rows={[
              ["Bridge payment records", overview.finance.paymentRecords],
              ["Loop payment events (amount not in event ledger)", overview.finance.loopPaymentEvents],
              ["Processed Loop payment events", overview.finance.loopProcessedPaymentEvents],
              ["Settlements", overview.finance.settlements],
              ["Refunds", rupees(overview.finance.refundsPaise)],
              ["Chargebacks", rupees(overview.finance.chargebacksPaise)],
            ]} />
            <StatusPanel title="Marketplace & Deals" rows={[
              ["Buyer prospects", overview.marketplace.buyerProspects],
              ["Buyer interests", overview.marketplace.buyerInterests],
              ["Deals", overview.deals.total],
              ["Title licenses", overview.deals.licenses],
            ]} />
            <StatusPanel title="Loop OTT" rows={[
              ["Publications", overview.loop.publications],
              ["TVOD orders", overview.loop.tvodOrders],
              ["Captured TVOD", overview.loop.tvodByStatus.captured ?? 0],
              ["Revoked publications", overview.loop.byStatus.revoked ?? 0],
            ]} />
            <StatusPanel title="Story & Concept Sales" rows={[
              ["Submissions", overview.storyConcept.submissions],
              ["Curation pending", overview.storyConcept.curation.PENDING ?? 0],
              ["Legal pending", overview.storyConcept.legal.PENDING ?? 0],
              ["Editorial pending", overview.storyConcept.editorial.PENDING ?? 0],
            ]} />
          </div>
        ) : null}
      </section>

      <section aria-labelledby="audit-title" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 id="audit-title" className="font-display text-xl font-semibold">Audit activity</h2>
          <span className="text-xs text-muted">{overviewUnavailable ? "—" : `${overview?.audit.total.toLocaleString("en-IN")} records`}</span>
        </div>
        {overview?.audit.recent.length ? (
          <ul className="divide-y divide-line border border-line">
            {overview.audit.recent.map((entry: { action: string; entity_type: string; created_at: string }, index: number) => (
              <li key={`${entry.created_at}-${index}`} className="flex flex-wrap justify-between gap-2 px-4 py-3 text-sm">
                <span className="font-medium">{entry.action} · {entry.entity_type}</span>
                <time className="text-xs text-muted">{new Date(entry.created_at).toLocaleString("en-IN")}</time>
              </li>
            ))}
          </ul>
        ) : overviewQ.isError ? (
          <p className="text-sm text-accent">Audit activity unavailable.</p>
        ) : (
          <p className="text-sm text-muted">No audit activity returned.</p>
        )}
      </section>

      <section aria-labelledby="portfolio-title" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 id="portfolio-title" className="font-display text-xl font-semibold">Business title portfolio</h2>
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


function StatusPanel({ title, rows }: { title: string; rows: Array<[string, string | number]> }) {
  return (
    <div className="border border-line p-4">
      <h3 className="font-semibold">{title}</h3>
      <dl className="mt-3 space-y-2">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-center justify-between gap-3 text-sm">
            <dt className="text-muted">{label}</dt><dd className="font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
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
