import { useQuery } from "@tanstack/react-query";
import { getStudioInsights } from "@/lib/bridge/studio-operations";

type StudioActor = { userId: string; organizationId?: string | null };

function pretty(value: string) {
  return value.replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function money(paise: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(paise / 100);
}

function Metric({ label, value, detail }: { label: string; value: string | number; detail?: string }) {
  return (
    <article className="rounded-sm border border-line bg-surface p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
      {detail ? <p className="mt-1 text-xs text-muted">{detail}</p> : null}
    </article>
  );
}

function StatusList({ title, rows }: { title: string; rows: Array<{ status: string; count: number }> }) {
  return (
    <section className="rounded-sm border border-line p-4">
      <h4 className="font-semibold">{title}</h4>
      {!rows.length ? <p className="mt-2 text-sm text-muted">No records yet.</p> : (
        <ul className="mt-2 divide-y divide-line">
          {rows.map((row) => (
            <li key={row.status} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="text-muted">{pretty(row.status)}</span>
              <span className="font-semibold tabular-nums">{row.count}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function StudioInsightsDesk({ actor }: { actor: StudioActor }) {
  const query = useQuery({
    queryKey: ["studio-insights", actor.userId, actor.organizationId],
    queryFn: () => getStudioInsights(),
    staleTime: 30_000,
    retry: 1,
  });

  if (query.isPending) return <p className="text-sm text-muted">Loading Studio insights from verified records…</p>;
  if (query.isError) {
    return (
      <div role="alert" className="rounded-sm border border-line p-4 text-sm">
        <p>Studio insights are unavailable. No estimated metrics are displayed.</p>
        <button type="button" className="mt-2 font-semibold text-accent underline" onClick={() => void query.refetch()}>Retry</button>
      </div>
    );
  }

  const data = query.data;
  const totalProjects = data.projects.total;
  const totalDits = data.dit.sessions;
  const totalServices = data.services.total;
  const hasRecords = data.titles.total + totalProjects + data.schedule.total + totalDits + totalServices + data.deliveries.total + data.ownerSubmissions.total > 0;

  return (
    <section className="space-y-4">
      <div>
        <h3 className="font-display text-xl font-semibold">Studio Insights</h3>
        <p className="mt-1 text-sm text-muted">Live summaries from your authorized Studio records. Financial totals below are service invoices only; licensing statements are shown separately.</p>
      </div>
      {!hasRecords ? (
        <p className="rounded-sm border border-line p-4 text-sm text-muted">No production, schedule, DIT, service or delivery activity is recorded for this Studio organization yet. Metrics will appear when genuine records are created through the workspace.</p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric label="Finished films" value={data.titles.total} />
        <Metric label="Production projects" value={totalProjects} />
        <Metric label="Upcoming events" value={data.schedule.upcomingNext30Days} detail="Next 30 days" />
        <Metric label="DIT sessions" value={totalDits} detail={data.dit.sourceFiles + " source files registered"} />
        <Metric label="Service requests" value={totalServices} />
        <Metric label="Delivery jobs" value={data.deliveries.total} />
        {data.invoices ? (
          <>
            <Metric label="Paid service invoices" value={money(data.invoices.paidPaise)} detail={data.invoices.paid + " invoices"} />
            <Metric label="Unpaid service invoices" value={money(data.invoices.unpaidPaise)} detail={data.invoices.unpaid + " invoices"} />
          </>
        ) : (
          <Metric label="Financial details" value="Restricted" detail="Studio owners and admins only" />
        )}
      </div>
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        <StatusList title="Title status" rows={data.titles.byStatus} />
        <StatusList title="Production project status" rows={data.projects.byStatus} />
        <StatusList title="Schedule status" rows={[
          { status: "UPCOMING_NEXT_30_DAYS", count: data.schedule.upcomingNext30Days },
          { status: "COMPLETED", count: data.schedule.completed },
          { status: "ALL_EVENTS", count: data.schedule.total },
        ]} />
        <StatusList title="DIT session status" rows={data.dit.byStatus} />
        <StatusList title="Service request status" rows={data.services.byStatus} />
        <StatusList title="Delivery status" rows={data.deliveries.byStatus} />
        <StatusList title="Owner submission status" rows={data.ownerSubmissions.byStatus} />
      </div>
      <p className="text-xs text-muted">Updated {new Date(data.generatedAt).toLocaleString("en-IN")}. Only persisted, organization-scoped records are included.</p>
    </section>
  );
}
