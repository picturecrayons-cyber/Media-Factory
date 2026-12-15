import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { getStudioDashboardOverview } from "@/lib/bridge/studio-dashboard";
import type { BridgeActor } from "@/lib/bridge/session";

type Props = { actor: BridgeActor };

function money(paise: number | string | null | undefined): string {
  if (paise == null || !Number.isFinite(Number(paise))) return "Not available";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(paise) / 100);
}

function date(value: string | null | undefined): string {
  if (!value) return "Not scheduled";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? "Date not verified"
    : new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(parsed);
}

function statusClass(status: string): string {
  const value = status.toUpperCase();
  if (["ACTIVE", "AVAILABLE", "PAID", "PASSED", "VALID", "COMPLETED"].includes(value)) {
    return "border-emerald-500/30 bg-emerald-500/5 text-emerald-700";
  }
  if (["FAILED", "REJECTED", "BLOCKED", "PAUSED", "REVOKED"].includes(value)) {
    return "border-rose-500/30 bg-rose-500/5 text-rose-700";
  }
  return "border-line bg-surface-muted text-muted";
}

function Status({ value }: { value: string }) {
  return (
    <span className={`inline-flex rounded-full border px-2 py-1 text-[10px] font-semibold uppercase tracking-wide ${statusClass(value)}`}>
      {value.replaceAll("_", " ")}
    </span>
  );
}

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-sm border border-line p-4 sm:p-5">
      <div>
        <h3 className="font-display text-lg font-semibold">{title}</h3>
        {description ? <p className="mt-1 text-sm text-muted">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

export function StudioDashboardOverview({ actor }: Props) {
  const query = useQuery({
    queryKey: ["studio-dashboard-overview", actor.organizationId],
    queryFn: () => getStudioDashboardOverview(),
    enabled: actor.accountType === "studio" && !actor.internalRole && Boolean(actor.organizationId),
    retry: 1,
  });

  if (query.isLoading) {
    return <div className="rounded-sm border border-line p-5 text-sm text-muted">Loading organization-scoped Studio overview…</div>;
  }
  if (query.isError || !query.data) {
    return (
      <div role="alert" className="rounded-sm border border-rose-500/30 p-4 text-sm">
        Studio overview could not be loaded. Organization data remains hidden until the active membership can be verified.
      </div>
    );
  }

  const data = query.data;
  const ledger = data.finance?.serviceLedger ?? [];
  const ledgerAmount = (kind: string) => Number(ledger.find((row) => row.entry_type === kind)?.amount_paise ?? 0);
  const titleStatuses = data.portfolio.titleStatuses;
  const openMilestones = data.production.milestones.filter((row) => !["COMPLETED", "CANCELLED"].includes(String(row.status).toUpperCase()));
  const upcomingEvents = data.production.schedule.filter((row) => new Date(row.starts_at ?? "").getTime() >= Date.now());
  const outstandingInvoices = data.finance?.serviceInvoices;

  return (
    <div className="space-y-5">
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Studio portfolio summary">
        <article className="rounded-sm border border-line p-4">
          <p className="text-xs text-muted">Studio titles</p>
          <p className="mt-1 font-display text-2xl font-semibold tabular-nums">{data.portfolio.totalTitles}</p>
        </article>
        <article className="rounded-sm border border-line p-4">
          <p className="text-xs text-muted">Production projects</p>
          <p className="mt-1 font-display text-2xl font-semibold tabular-nums">{data.permissions.canReadProduction ? data.production.projects.length : "—"}</p>
        </article>
        <article className="rounded-sm border border-line p-4">
          <p className="text-xs text-muted">Open milestones</p>
          <p className="mt-1 font-display text-2xl font-semibold tabular-nums">{data.permissions.canReadProduction ? openMilestones.length : "—"}</p>
        </article>
        <article className="rounded-sm border border-line p-4">
          <p className="text-xs text-muted">Upcoming schedule items</p>
          <p className="mt-1 font-display text-2xl font-semibold tabular-nums">{data.permissions.canReadProduction ? upcomingEvents.length : "—"}</p>
        </article>
      </section>

      <Section title="Portfolio analytics" description="Counts are calculated from active Studio-owned title records. They are not publication, rights-ownership or Loop-readiness certification.">
        {titleStatuses.length ? (
          <div className="flex flex-wrap gap-2">
            {titleStatuses.map((item) => (
              <div key={item.status} className="flex items-center gap-2 rounded-sm border border-line px-3 py-2 text-sm">
                <Status value={item.status} />
                <span className="font-semibold tabular-nums">{item.count}</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted">No Studio titles are currently linked to this active organization.</p>
        )}
      </Section>

      <Section title="Production projects" description="Organization-scoped project records. Project creation and editing remain in their authorized workflows.">
        {!data.permissions.canReadProduction ? <p className="text-sm text-muted">Production data is not included in this role's permissions.</p> : data.production.projects.length ? (
          <div className="divide-y divide-line">
            {data.production.projects.map((project) => (
              <div key={project.id} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div>
                  <p className="font-semibold">{project.name}</p>
                  <p className="mt-1 text-xs text-muted">{project.project_code || project.production_type} · {project.primary_location || "Location not set"}</p>
                  <p className="mt-1 text-xs text-muted">{project.planned_start_date || "Start not set"} – {project.planned_end_date || "End not set"}</p>
                </div>
                <Status value={project.status} />
              </div>
            ))}
          </div>
        ) : <p className="text-sm text-muted">No production projects are recorded for this organization yet.</p>}
      </Section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Production milestones">
          {!data.permissions.canReadProduction ? <p className="text-sm text-muted">Production data is not included in this role's permissions.</p> : data.production.milestones.length ? (
            <div className="space-y-3">
              {data.production.milestones.slice(0, 12).map((item) => (
                <div key={item.id} className="border-b border-line pb-3 last:border-0 last:pb-0">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-medium">{item.label}</p>
                      <p className="text-xs text-muted">{item.title_name}</p>
                    </div>
                    <Status value={item.status} />
                  </div>
                  <p className="mt-1 text-xs text-muted">Due: {date(item.due_at)}</p>
                </div>
              ))}
            </div>
          ) : <p className="text-sm text-muted">No milestones are recorded yet.</p>}
        </Section>

        <Section title="Schedule">
          {!data.permissions.canReadProduction ? <p className="text-sm text-muted">Schedule data is not included in this role's permissions.</p> : data.production.schedule.length ? (
            <div className="space-y-3">
              {data.production.schedule.slice(0, 12).map((item) => (
                <div key={item.id} className="border-b border-line pb-3 last:border-0 last:pb-0">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-medium">{item.label}</p>
                      <p className="text-xs text-muted">{item.title_name} · {item.event_type}</p>
                    </div>
                    <Status value={item.status} />
                  </div>
                  <p className="mt-1 text-xs text-muted">{date(item.starts_at)} – {date(item.ends_at)}</p>
                  {item.location ? <p className="text-xs text-muted">{item.location}</p> : null}
                </div>
              ))}
            </div>
          ) : <p className="text-sm text-muted">No Studio schedule events are recorded yet.</p>}
        </Section>
      </div>

      <Section title="Rights & licensing" description="Status counts only. Legal evidence, ownership certification and final approvals remain in the private internal review process.">
        {data.permissions.canReadLicensing && data.licensing ? (
          <div className="grid gap-4 sm:grid-cols-3">
            {[
              ["Title licences", data.licensing.titleLicenses],
              ["Language rights", data.licensing.languageRights],
              ["License packages", data.licensing.packages],
            ].map(([label, rows]) => (
              <div key={String(label)}>
                <p className="text-sm font-semibold">{String(label)}</p>
                {(rows as Array<{ status: string; count: number }>).length ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {(rows as Array<{ status: string; count: number }>).map((row) => (
                      <span key={row.status} className="rounded-sm border border-line px-2 py-1 text-xs">
                        {row.status.replaceAll("_", " ")} · <strong>{row.count}</strong>
                      </span>
                    ))}
                  </div>
                ) : <p className="mt-1 text-xs text-muted">No records.</p>}
              </div>
            ))}
          </div>
        ) : <p className="text-sm text-muted">Licensing summary is available to Studio Owner, Admin and Finance roles only.</p>}
      </Section>

      <Section title="Services & products" description="Customer-visible active services and current published prices. Internal cost, margin and commercial configuration are not exposed here.">
        {data.services.catalog.length ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              {data.services.catalog.slice(0, 12).map((item) => (
                <article key={item.code} className="rounded-sm border border-line p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold">{item.name}</p>
                      <p className="text-xs text-muted">{item.category} · {item.unit_label}</p>
                    </div>
                    <Status value={item.fulfillment_status} />
                  </div>
                  <p className="mt-2 text-sm text-muted">{item.description}</p>
                  <p className="mt-2 text-sm font-semibold">
                    {item.base_price_paise == null ? "Quote required" : money(item.base_price_paise)}
                    {item.minimum_price_paise != null ? ` · minimum ${money(item.minimum_price_paise)}` : ""}
                  </p>
                </article>
              ))}
            </div>
            {data.services.catalog.length > 12 ? (
              <details className="rounded-sm border border-line p-3">
                <summary className="cursor-pointer text-sm font-semibold">View full service catalogue ({data.services.catalog.length} services)</summary>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {data.services.catalog.slice(12).map((item) => (
                    <article key={item.code} className="rounded-sm border border-line p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div><p className="font-semibold">{item.name}</p><p className="text-xs text-muted">{item.category} · {item.unit_label}</p></div>
                        <Status value={item.fulfillment_status} />
                      </div>
                      <p className="mt-2 text-sm text-muted">{item.description}</p>
                      <p className="mt-2 text-sm font-semibold">
                        {item.base_price_paise == null ? "Quote required" : money(item.base_price_paise)}
                        {item.minimum_price_paise != null ? ` · minimum ${money(item.minimum_price_paise)}` : ""}
                      </p>
                    </article>
                  ))}
                </div>
              </details>
            ) : null}
          </>
        ) : <p className="text-sm text-muted">No customer-visible services are currently listed.</p>}
      </Section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Service requests, quotes & orders">
          {!data.permissions.canReadServices ? (
            <p className="text-sm text-muted">Service request, quote and order details are available to Studio Owner, Admin, Producer and Finance roles.</p>
          ) : (
            <div className="space-y-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">Requests</p>
                {data.services.requests.length ? data.services.requests.slice(0, 8).map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-3 border-b border-line py-2">
                    <div><p className="text-sm font-medium">{item.category}</p><p className="text-xs text-muted">{item.title_name || "Studio request"} · {date(item.created_at)}</p></div>
                    <Status value={item.status} />
                  </div>
                )) : <p className="mt-1 text-sm text-muted">No service requests.</p>}
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">Quotes</p>
                {data.services.quotes.length ? data.services.quotes.slice(0, 8).map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-3 border-b border-line py-2">
                    <div><p className="text-sm font-medium">{item.quote_number} · {item.title_name}</p><p className="text-xs text-muted">{money(item.total_paise)} · {date(item.created_at)}</p></div>
                    <Status value={item.status} />
                  </div>
                )) : <p className="mt-1 text-sm text-muted">No service quotes.</p>}
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">Orders</p>
                {data.services.orders.length ? data.services.orders.slice(0, 8).map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-3 border-b border-line py-2">
                    <div><p className="text-sm font-medium">{item.title_name}</p><p className="text-xs text-muted">{money(item.amount_paise)} · {date(item.created_at)}</p></div>
                    <Status value={item.status} />
                  </div>
                )) : <p className="mt-1 text-sm text-muted">No service orders.</p>}
              </div>
            </div>
          )}
        </Section>

        <Section title="Revenue & statements" description="Only role-authorized, source-backed totals are shown. These figures are not a complete accounting reconciliation or payout statement.">
          {data.permissions.canReadFinance && data.finance ? (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-sm border border-line p-3">
                  <p className="text-xs text-muted">TVOD captured receipts · amount evidence</p>
                  <p className="mt-1 text-lg font-semibold tabular-nums">{money(data.finance.tvod.gross_amount_paise)}</p>
                  <p className="text-xs text-muted">{data.finance.tvod.amount_evidence_count} of {data.finance.tvod.receipt_count} receipts have INR amount evidence</p>
                </div>
                <div className="rounded-sm border border-line p-3">
                  <p className="text-xs text-muted">Verified licensing receipts · net</p>
                  <p className="mt-1 text-lg font-semibold tabular-nums">{money(data.finance.licensingReceipts.net_amount_paise)}</p>
                  <p className="text-xs text-muted">{data.finance.licensingReceipts.receipt_count} verified receipts</p>
                </div>
                <div className="rounded-sm border border-line p-3">
                  <p className="text-xs text-muted">Service revenue ledger</p>
                  <p className="mt-1 text-lg font-semibold tabular-nums">{money(ledgerAmount("REVENUE"))}</p>
                </div>
                <div className="rounded-sm border border-line p-3">
                  <p className="text-xs text-muted">Outstanding service invoices</p>
                  <p className="mt-1 text-lg font-semibold tabular-nums">{money(outstandingInvoices?.outstanding_amount_paise)}</p>
                  <p className="text-xs text-muted">{outstandingInvoices?.outstanding_count ?? 0} outstanding of {outstandingInvoices?.invoice_count ?? 0}</p>
                </div>
              </div>
              <details className="rounded-sm border border-line p-3">
                <summary className="cursor-pointer text-sm font-semibold">Ledger breakdown</summary>
                <div className="mt-3 space-y-2">
                  {data.finance.serviceLedger.map((row) => (
                    <div key={row.entry_type} className="flex items-center justify-between gap-3 text-sm">
                      <span>{row.entry_type.replaceAll("_", " ")}</span><strong className="tabular-nums">{money(row.amount_paise)}</strong>
                    </div>
                  ))}
                  {data.finance.licensingAllocations.map((row) => (
                    <div key={row.beneficiary_type + row.status} className="flex items-center justify-between gap-3 text-sm">
                      <span>Licensing allocation · {row.beneficiary_type} · {row.status}</span><strong className="tabular-nums">{money(row.amount_paise)}</strong>
                    </div>
                  ))}
                </div>
              </details>
            </div>
          ) : <p className="text-sm text-muted">Finance statements and revenue totals are available to Studio Owner, Admin and Finance roles only.</p>}
        </Section>
      </div>

      <Section title="Assets & deliveries" description="Aggregate counts only. Private storage object keys and download credentials are never exposed in this overview.">
        {!data.permissions.canReadProduction ? (
          <p className="text-sm text-muted">Asset and delivery summaries are not included in this role's permissions.</p>
        ) : (
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <p className="text-sm font-semibold">Asset verification</p>
              {data.assetsDelivery.assets.length ? (
                <div className="mt-2 space-y-2">
                  {data.assetsDelivery.assets.map((item) => (
                    <div key={item.asset_group + item.processing_state} className="flex items-center justify-between gap-3 text-sm">
                      <span>{item.asset_group.replaceAll("_", " ")} · {item.processing_state.replaceAll("_", " ")}</span>
                      <strong className="tabular-nums">{item.count}</strong>
                    </div>
                  ))}
                </div>
              ) : <p className="mt-1 text-sm text-muted">No versioned assets are recorded.</p>}
            </div>
            <div>
              <p className="text-sm font-semibold">Delivery jobs</p>
              {data.assetsDelivery.jobs.length ? (
                <div className="mt-2 space-y-2">
                  {data.assetsDelivery.jobs.map((item) => (
                    <div key={item.job_type + item.status} className="flex items-center justify-between gap-3 text-sm">
                      <span>{item.job_type.replaceAll("_", " ")} · {item.status.replaceAll("_", " ")}</span>
                      <strong className="tabular-nums">{item.count}</strong>
                    </div>
                  ))}
                </div>
              ) : <p className="mt-1 text-sm text-muted">No delivery jobs are recorded.</p>}
            </div>
          </div>
        )}
      </Section>

      <Section title="Notifications & activity">
        {data.notifications.length ? (
          <div className="divide-y divide-line">
            {data.notifications.map((item) => (
              <div key={item.id} className="py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="font-medium">{item.title}</p>
                  <span className="text-xs text-muted">{date(item.created_at)}</span>
                </div>
                <p className="mt-1 text-sm text-muted">{item.message}</p>
                {!item.read_at ? <span className="mt-2 inline-block text-[10px] font-semibold uppercase tracking-wide text-accent">Unread</span> : null}
              </div>
            ))}
          </div>
        ) : <p className="text-sm text-muted">No recent notifications.</p>}
      </Section>

      <p className="text-right text-[11px] text-muted">Studio data refreshed: {date(data.sourceAsOf)} · Role: {data.membershipRole || "Not verified"}</p>
    </div>
  );
}
