import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listTitles, listTitleOwnershipExceptions } from "@/lib/bridge/titles";
import { getDashboardSession } from "@/lib/bridge/session";
import { TitlePosterGallery } from "@/components/bridge/title-desk";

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

      <OwnershipReconciliation />

      <section aria-labelledby="control-title" className="space-y-3">
        <h2 id="control-title" className="font-display text-xl font-semibold">Control & network</h2>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <Command to="/admin/workstations" title="Titles & concepts" />
          <Command to="/admin/submissions" title="Owner submission queue" />
          <Command to="/admin/services" title="Services desk" />
          <Command to="/admin/integrations" title="Integration health" />
          <Command to="/admin/buyers" title="Buyer management" />
          <Command to="/admin/users" title="Team & access" />
          <Command to="/admin/organizations" title="People & organisations" />
          <Command to="/admin/audit" title="Audit log" />
          <Command to="/security" title="Security review" />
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


function OwnershipReconciliation() {
  const query = useQuery({
    queryKey: ["bridge-title-ownership-exceptions"],
    queryFn: () => listTitleOwnershipExceptions(),
    retry: false,
  });
  const exceptions = query.data?.exceptions ?? [];
  const labels: Record<string, string> = {
    OWNER_PROFILE_MISSING: "No Bridge profile matches the title owner ID",
    TITLE_PROFILE_ACCOUNT_TYPE_MISMATCH: "Title owner account type differs from the linked Bridge profile",
    STUDIO_ORGANIZATION_MAPPING_MISMATCH: "Studio title organization differs from the linked profile organization",
    ACTIVE_STUDIO_OWNER_MEMBERSHIP_MISSING: "The linked profile has no active Studio owner membership",
  };

  return (
    <section aria-labelledby="ownership-reconciliation-title" className="space-y-3 rounded-sm border border-line p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="ownership-reconciliation-title" className="font-display text-xl font-semibold">Title ownership reconciliation</h2>
          <p className="mt-1 text-xs text-muted">Read-only · No owner, organization, rights or publication fields are changed</p>
        </div>
        <span className="text-xs font-semibold">
          {query.isPending ? "Checking…" : query.isError ? "Unavailable" : `${exceptions.length} exceptions`}
        </span>
      </div>
      {query.isPending ? <p className="text-sm text-muted">Checking title-to-profile ownership mappings…</p> : null}
      {query.isError ? <p role="alert" className="text-sm text-accent">Ownership reconciliation could not be loaded. No clean result is assumed.</p> : null}
      {!query.isPending && !query.isError && exceptions.length === 0 ? (
        <p className="text-sm text-muted">No title/profile ownership mismatches were returned.</p>
      ) : null}
      <div className="space-y-3">
        {exceptions.map((item) => (
          <article key={item.titleId} className="border-t border-line pt-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-semibold">{item.titleName}</p>
                <p className="mt-1 text-xs text-muted">{item.titleStatus} · {item.recordClassification} · owner {item.ownerUserId.slice(0, 8)}…</p>
              </div>
              <Link to="/title/$id" params={{ id: item.titleId }} className="text-xs font-semibold text-accent hover:underline">Open title →</Link>
            </div>
            <p className="mt-2 text-xs text-muted">
              Title owner: {item.titleOwnerAccountType} · Profile: {item.profileAccountType ?? "missing"}
            </p>
            <p className="text-xs text-muted">
              Title organization: {item.titleOwnerOrganizationId ?? "not assigned"} · Profile organization: {item.profileOrganizationName ?? item.profileOrganizationId ?? "not assigned"}
            </p>
            <p className="text-xs text-muted">
              Bridge↔Loop identity link: {item.identityVerified ? "verified" : "not verified / not linked"} · Active owner membership: {item.activeOwnerMembership ? "yes" : "not confirmed"}
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-accent">
              {item.reasons.map((reason) => <li key={reason}>{labels[reason] ?? reason}</li>)}
            </ul>
          </article>
        ))}
      </div>
      <p className="text-xs text-muted">
        Exceptions require verified ownership evidence and an authorized, audited correction. This report never infers or transfers ownership.
      </p>
    </section>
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
