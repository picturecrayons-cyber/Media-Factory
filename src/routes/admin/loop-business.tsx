import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { DeskHeader } from "@/components/bridge/ia-clarity";
import { getLoopBusiness, type LoopBusiness, type LoopBusinessPayment, type LoopBusinessUser } from "@/lib/bridge/loop-business";
import { loopStuckCounts, loopStuckStatus } from "@/lib/bridge/loop-business-stuck";
import {
  LOOP_BI_TABS,
  completionPct,
  expiredUsers,
  filmsCsv,
  isLoopBiTab,
  paidVoucherSplit,
  paymentsCsv,
  pct,
  reconciliation,
  registrationsByDay,
  renewalDue,
  rentalStates,
  revenueSeries,
  shouldShowChart,
  usersCsv,
  type LoopBiTab,
  type RevenueBucket,
  type SeriesPeriod,
} from "@/lib/bridge/loop-bi";

// Loop Business Intelligence & Revenue Dashboard (founder 2026-12-27):
// Overview / Users & Subscribers / Film Analytics / Subscriptions &
// Rentals / Revenue & Settlements / Reports & Analytics as search-param
// tabs on the existing Super Admin desk. One signed Loop payload feeds
// every tab (queryKey unchanged — Sales Command shares it). Honesty
// rules: paid != voucher, streaming is position reached not minutes
// watched, rental purchase/active/expired are separate bases, and
// fees/net/settlement/rights-share show "not verified yet" instead of
// fabricated numbers until their source is verified.
export const Route = createFileRoute("/admin/loop-business")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  validateSearch: (search: Record<string, unknown>): { tab?: LoopBiTab } => ({
    tab: isLoopBiTab(search.tab) ? search.tab : undefined,
  }),
  component: Page,
});

const money = (paise: number | null | undefined) =>
  paise === null || paise === undefined
    ? "—"
    : new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(paise / 100);
const date = (value: string | null) =>
  value ? new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—";
const dateTime = (value: string | null) =>
  value ? new Date(value).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "—";
const streamTime = (seconds: number | null) => {
  if (seconds === null) return "Not tracked yet";
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};
const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("") || "L";
const ago = (value: string | null) => {
  if (!value) return "never recorded";
  const minutes = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 60_000));
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
};

type UserFilter = "all" | "active" | "paid" | "voucher" | "expired" | "no-plan" | "rented" | "rented-not-watched";
type UserSort = "newest" | "sign-in" | "paid" | "streaming";

function Page() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => (
        <BridgeShell actor={actor} title="Loop Business">
          <DeskHeader
            desk="Loop Business"
            purpose="Crayons Loop users, subscriptions, payments, streaming, film analytics and revenue — live from Loop production."
            whoNext="super_admin"
          />
          <LoopBusinessBody />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function LoopBusinessBody() {
  const search = Route.useSearch() as { tab?: LoopBiTab };
  const tab: LoopBiTab = isLoopBiTab(search.tab) ? search.tab : "overview";
  const query = useQuery({
    queryKey: ["loop-business"],
    queryFn: () => getLoopBusiness(),
    staleTime: 30_000,
    retry: 1,
  });

  if (query.isPending) {
    return (
      <div className="space-y-3" aria-label="Loading Loop business">
        <div className="h-40 animate-pulse rounded-3xl bg-elevated" />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => <div key={i} className="h-28 animate-pulse rounded-3xl bg-elevated" />)}
        </div>
        <p className="text-sm text-muted">Loading Loop users, revenue and streaming…</p>
      </div>
    );
  }
  if (query.isError || !query.data) {
    return (
      <div className="rounded-3xl border border-line bg-surface p-6">
        <h2 className="font-display text-xl font-semibold">Loop business data unavailable</h2>
        <p className="mt-2 text-sm text-muted">
          Bridge could not read Loop production just now. No figures are shown rather than wrong figures.
        </p>
        <button type="button" onClick={() => void query.refetch()} className="mt-4 min-h-11 rounded-full bg-fg px-5 text-sm font-semibold text-bg">
          Try again
        </button>
      </div>
    );
  }

  const data: LoopBusiness = query.data;
  const t = data.totals;
  const payments = data.payments ?? data.recentPayments;
  const paymentsCapped = !data.payments;
  const split = paidVoucherSplit(t);
  const voucherWaiting = data.users.filter((u) => !u.planActive && u.voucherRedeemed === false).length;
  const stuck = loopStuckCounts(data.users);
  // Revenue-closest next action first.
  const nextAction =
    stuck.rentedNotWatched > 0
      ? `${stuck.rentedNotWatched} user${stuck.rentedNotWatched === 1 ? "" : "s"} rented but not watched yet — check playback / remind before the 48h window ends`
      : voucherWaiting > 0
        ? `${voucherWaiting} user${voucherWaiting === 1 ? "" : "s"} still to redeem the Welcome voucher (why not yet is not tracked)`
        : stuck.planNoRent > 0
          ? `${stuck.planNoRent} user${stuck.planNoRent === 1 ? "" : "s"} with an active plan have not rented a film yet`
          : null;

  return (
    <div className="space-y-5">
      {/* Hero + next action stay visible on every tab. */}
      <section aria-label="Loop business summary" className="overflow-hidden rounded-3xl bg-fg text-bg shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4 p-5 sm:p-7">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] opacity-70">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-accent px-2.5 py-1 text-[10px] font-bold uppercase tracking-widest text-white">
                <span className="h-1.5 w-1.5 rounded-full bg-white" aria-hidden="true" /> Live
              </span>
              Gross revenue · Loop production
            </p>
            <p className="mt-2 font-display text-5xl font-semibold tabular-nums sm:text-6xl">{money(t.totalRevenuePaise)}</p>
            <p className="mt-2 text-sm opacity-80">
              {t.rentals} film rental{t.rentals === 1 ? "" : "s"} · {t.activeSubscribers} active subscriber{t.activeSubscribers === 1 ? "" : "s"}
              {split.paid !== null ? ` (${split.paid} paid · ${split.voucher} voucher)` : " (paid/voucher split unavailable)"}
              {" "}· {t.users} user{t.users === 1 ? "" : "s"} · Plans {money(t.subscriptionRevenuePaise)} · Rentals {money(t.rentalRevenuePaise)}
              {(t.rentalRevenueUnknownCount ?? 0) > 0 ? ` · ${t.rentalRevenueUnknownCount} rental amount not verified yet` : ""}
              {(t.unfulfilledCapturedRentals ?? 0) > 0 ? ` · ${t.unfulfilledCapturedRentals} captured rentals awaiting access review` : ""}
              {(t.legacyPlanRevenuePaise ?? 0) > 0 ? ` · Legacy pass collected ${money(t.legacyPlanRevenuePaise)} (access not restored)` : ""}
            </p>
            <div className="mt-3 flex flex-wrap gap-2" aria-label="Where users are stuck">
              {[
                [`${stuck.waitingAtPlan} waiting at plan step`, stuck.waitingAtPlan],
                [`${stuck.planNoRent} plan active, not rented`, stuck.planNoRent],
                [`${stuck.rentedNotWatched} rented, not watched yet`, stuck.rentedNotWatched],
                [`${stuck.rentedUnknown} rented, watching unknown`, stuck.rentedUnknown],
                [`${stuck.watching + stuck.completed} watching / completed`, stuck.watching + stuck.completed],
              ].filter(([, count]) => Number(count) > 0).map(([label]) => (
                <span key={String(label)} className="inline-flex rounded-full border border-bg/30 px-3 py-1.5 text-xs font-semibold">
                  {label}
                </span>
              ))}
            </div>
            {nextAction ? <p className="mt-2 text-xs opacity-80">Next action: {nextAction}</p> : null}
          </div>
          <div className="shrink-0 text-right">
            <button
              type="button"
              onClick={() => void query.refetch()}
              disabled={query.isFetching}
              className="min-h-11 rounded-full border border-bg/30 px-4 text-sm font-semibold transition hover:border-bg disabled:opacity-60"
            >
              {query.isFetching ? "Refreshing…" : "↻ Refresh"}
            </button>
            <p className="mt-2 text-xs opacity-70">Updated {dateTime(data.generatedAt)}</p>
          </div>
        </div>
      </section>

      {/* Mobile: 2 rows x 3, no horizontal scroll. */}
      <nav aria-label="Loop business sections" className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap">
        {LOOP_BI_TABS.map((item) => (
          <Link
            key={item.id}
            to="/admin/loop-business"
            search={{ tab: item.id }}
            aria-current={tab === item.id ? "page" : undefined}
            className={`flex min-h-11 items-center justify-center rounded-full border px-3 text-center text-xs font-semibold transition sm:px-4 sm:text-sm ${tab === item.id ? "border-accent bg-accent text-white" : "border-line bg-surface text-muted hover:border-accent hover:text-fg"}`}
          >
            {item.label}
          </Link>
        ))}
      </nav>

      {tab === "overview" ? <OverviewTab data={data} payments={payments} /> : null}
      {tab === "users" ? <UsersTab data={data} /> : null}
      {tab === "films" ? <FilmsTab data={data} /> : null}
      {tab === "subscriptions" ? <SubscriptionsTab data={data} /> : null}
      {tab === "revenue" ? <RevenueTab data={data} payments={payments} paymentsCapped={paymentsCapped} /> : null}
      {tab === "reports" ? <ReportsTab data={data} payments={payments} paymentsCapped={paymentsCapped} /> : null}

      <p className="px-1 text-xs leading-5 text-muted">
        Gross figures before Razorpay fees, refunds and tax unless a row says otherwise. Streaming is the resume
        position reached per film (from 27 Dec tracking), not minutes watched — rewatches and repeat viewing are
        not counted yet. Unavailable means not tracked/verified yet, never zero.
      </p>
    </div>
  );
}

function OverviewTab({ data, payments }: { data: LoopBusiness; payments: LoopBusinessPayment[] }) {
  const t = data.totals;
  const split = paidVoucherSplit(t);
  const rentals = rentalStates(t);
  const rentedUsers = data.users.filter((u) => u.rentals > 0).length;
  const startedUsers = data.users.filter((u) => (u.streamingSeconds ?? 0) > 0).length;
  const funnel = [
    { label: "Profiles created", value: t.profiles },
    { label: "Active plan", value: data.users.filter((u) => u.planActive).length },
    { label: "Rented a film", value: rentedUsers },
    { label: "Started watching", value: startedUsers },
  ];
  const funnelMax = Math.max(1, t.profiles);
  const daily = revenueSeries(payments, "day");
  return (
    <div className="space-y-5">
      <section aria-label="Loop totals" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Total users" value={String(t.users)} detail={`${t.profiles} profiles`} />
        <Kpi
          label="Active subscribers"
          value={String(t.activeSubscribers)}
          detail={split.paid !== null
            ? `${split.paid} paid · ${split.voucher} voucher · ${t.subscriptionsSold} paid plan${t.subscriptionsSold === 1 ? "" : "s"} sold`
            : `${t.subscriptionsSold} sold · ${t.promoSubscriptions} voucher granted · active split unavailable`}
        />
        <Kpi
          label="Film rentals"
          value={String(rentals.purchased)}
          detail={`${rentals.active} active now${rentals.activePaid !== null ? ` (${rentals.activePaid} paid · ${rentals.activePromo} voucher)` : ""} · ₹99 / 48 hours`}
        />
        <Kpi label="Revenue / user" value={t.users ? money(Math.round(t.totalRevenuePaise / t.users)) : "—"} detail="Gross, before fees and tax" />
      </section>
      <section aria-label="Loop catalogue and streaming" className="flex flex-wrap gap-x-6 gap-y-2 rounded-3xl border border-line bg-surface px-5 py-4 text-sm">
        <span><strong className="tabular-nums">{t.publishedTitles} live</strong> <span className="text-muted">of {t.catalogueTitles} catalogue titles</span></span>
        <span><strong className="tabular-nums">{streamTime(t.streamingSeconds)}</strong> <span className="text-muted">position reached{data.streamingAvailable ? " · resume-based, from 27 Dec tracking, not minutes watched" : " · watch-progress not applied yet"}</span></span>
        {data.planSummary.map((plan) => (
          <span key={plan.planKey}>
            <strong>{plan.label}</strong>{" "}
            <span className="text-muted">{plan.active} active · {plan.sold} sold · {plan.promoGranted} voucher · {money(plan.revenuePaise)}</span>
          </span>
        ))}
      </section>
      <section aria-label="Loop user funnel" className="rounded-3xl border border-line bg-surface p-5">
        <h3 className="font-display text-lg font-semibold">User journey</h3>
        <p className="text-xs text-muted">Profile → plan → rent → watch. The drop between steps is the next thing to fix.</p>
        <ol className="mt-4 space-y-3">
          {funnel.map((step, index) => (
            <li key={step.label} className="grid grid-cols-[9.5rem_1fr_3rem] items-center gap-3 text-sm sm:grid-cols-[12rem_1fr_4rem]">
              <span className="font-medium"><span className="mr-1.5 text-muted">{index + 1}.</span>{step.label}</span>
              <span className="h-3 overflow-hidden rounded-full bg-elevated" role="img" aria-label={`${step.label}: ${step.value} of ${t.profiles}`}>
                <span className="block h-full rounded-full bg-accent transition-all" style={{ width: `${Math.max(step.value ? 4 : 0, (step.value / funnelMax) * 100)}%` }} />
              </span>
              <strong className="text-right tabular-nums">{step.value}</strong>
            </li>
          ))}
        </ol>
      </section>
      {shouldShowChart(daily) ? (
        <section aria-label="Revenue by day" className="rounded-3xl border border-line bg-surface p-5">
          <h3 className="font-display text-lg font-semibold">Revenue by day</h3>
          <RevenueChart buckets={daily} />
        </section>
      ) : null}
    </div>
  );
}

function UsersTab({ data }: { data: LoopBusiness }) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<UserFilter>("all");
  const [sort, setSort] = useState<UserSort>("newest");
  const t = data.totals;
  const split = paidVoucherSplit(t);
  const nowMs = Date.now();
  const expired = expiredUsers(data.users, nowMs);
  const due = renewalDue(data.users, nowMs, 14);
  const registrations = registrationsByDay(data.users);
  const hasPlanSource = data.users.some((u) => u.planSource);
  const users = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const filtered = data.users.filter((u) => {
      if (filter === "active" && !u.planActive) return false;
      if (filter === "paid" && u.planSource !== "paid") return false;
      if (filter === "voucher" && u.planSource !== "voucher") return false;
      if (filter === "expired" && !expired.some((e) => e.id === u.id)) return false;
      if (filter === "no-plan" && u.planKey) return false;
      if (filter === "rented" && u.rentals === 0) return false;
      if (filter === "rented-not-watched" && loopStuckStatus(u).stage !== "rented-not-watched") return false;
      if (!needle) return true;
      return [u.name, u.email ?? "", u.phone ?? ""].some((v) => v.toLowerCase().includes(needle));
    });
    const by: Record<UserSort, (a: LoopBusinessUser, b: LoopBusinessUser) => number> = {
      newest: (a, b) => String(b.joinedAt ?? "").localeCompare(String(a.joinedAt ?? "")),
      "sign-in": (a, b) => String(b.lastSignInAt ?? "").localeCompare(String(a.lastSignInAt ?? "")),
      paid: (a, b) => b.paidPaise - a.paidPaise,
      streaming: (a, b) => (b.streamingSeconds ?? 0) - (a.streamingSeconds ?? 0),
    };
    return filtered.slice().sort(by[sort]);
    // expired is derived from data.users each render; ids are stable per payload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.users, search, filter, sort]);
  const rented = data.users.filter((u) => u.rentals > 0).length;
  const watching = data.users.filter((u) => (u.streamingSeconds ?? 0) > 0).length;
  return (
    <div className="space-y-5">
      <section aria-label="Subscriber summary" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Users" value={String(t.users)} detail={`${t.profiles} profiles · ${pct(t.profiles, t.users) ?? "—"}% completed a profile`} />
        <Kpi label="Paid subscribers" value={split.paid === null ? "—" : String(split.paid)} detail={split.paid === null ? "Split unavailable from Loop yet" : `${t.subscriptionsSold} paid plans sold all-time`} />
        <Kpi label="Voucher subscribers" value={split.voucher === null ? "—" : String(split.voucher)} detail={`${t.promoSubscriptions} voucher plans granted${t.promoRedemptions !== null ? ` · ${t.promoRedemptions} redemptions` : ""}`} />
        <Kpi label="Expired, not renewed" value={String(expired.length)} detail="Current plan rows; true churn needs plan history" />
      </section>
      <section aria-label="Conversion" className="rounded-3xl border border-line bg-surface p-5">
        <h3 className="font-display text-lg font-semibold">Conversion</h3>
        <p className="mt-1 text-sm text-muted">
          Profile {pct(t.profiles, t.users) ?? "—"}% of users · Active plan {pct(t.activeSubscribers, t.profiles) ?? "—"}% of profiles ·
          Rented {pct(rented, t.activeSubscribers) ?? "—"}% of active subscribers · Started watching {pct(watching, rented) ?? "—"}% of renters.
        </p>
        <p className="mt-2 text-xs leading-5 text-muted">
          Churn rate: unavailable — plans are one-time (no auto-renew/cancel), and a true churn rate needs
          expired-without-renewal history over a defined period. Expired-not-renewed above is the current count.
        </p>
        {registrations.length ? (
          <div className="mt-4">
            <h4 className="text-sm font-semibold">New registrations by day</h4>
            <ul className="mt-2 flex flex-wrap gap-2">
              {registrations.slice(-14).map((row) => (
                <li key={row.key} className="rounded-full bg-elevated px-3 py-1.5 text-xs font-semibold tabular-nums">
                  {date(row.key)} · {row.count}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {due.length ? (
          <div className="mt-4">
            <h4 className="text-sm font-semibold">Renewal due within 14 days ({due.length})</h4>
            <ul className="mt-2 space-y-1 text-sm text-muted">
              {due.map((u) => (
                <li key={u.id} className="truncate">{u.name} · {u.planSource === "paid" ? "Paid" : u.planSource === "voucher" ? "Voucher" : "Plan"} until {date(u.planExpiresAt)}</li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="mt-4 text-sm text-muted">No plan renewals due within 14 days.</p>
        )}
      </section>
      <section aria-label="Loop users" className="overflow-hidden rounded-3xl border border-line bg-surface">
        <div className="border-b border-line p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-lg font-semibold">Users & subscribers</h3>
              <p className="text-xs text-muted">{users.length} of {data.users.length} shown · where each person is stuck, plan, payment and streaming position</p>
            </div>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search name, email, mobile…"
              aria-label="Search Loop users"
              className="min-h-11 w-full rounded-full border border-line bg-bg px-4 text-sm outline-none focus:border-accent sm:w-72"
            />
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Filter users">
            {([
              ["all", "All users"],
              ["active", "Active plan"],
              ...(hasPlanSource ? [["paid", "Paid"], ["voucher", "Voucher"]] as Array<[UserFilter, string]> : []),
              ["expired", "Expired plan"],
              ["no-plan", "No plan"],
              ["rented", "Rented"],
              ["rented-not-watched", "Rented, not watched"],
            ] as Array<[UserFilter, string]>).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setFilter(value)}
                aria-pressed={filter === value}
                className={`min-h-10 rounded-full border px-4 text-sm font-semibold transition ${filter === value ? "border-accent bg-accent text-white" : "border-line text-muted hover:border-accent hover:text-fg"}`}
              >
                {label}
              </button>
            ))}
            <label className="ml-auto flex items-center gap-2 text-xs font-semibold text-muted">
              Sort
              <select
                value={sort}
                onChange={(event) => setSort(event.target.value as UserSort)}
                className="min-h-10 rounded-full border border-line bg-bg px-3 text-sm text-fg"
                aria-label="Sort users"
              >
                <option value="newest">Newest</option>
                <option value="sign-in">Last sign-in</option>
                <option value="paid">Most paid</option>
                <option value="streaming">Most streaming</option>
              </select>
            </label>
          </div>
        </div>
        <ul className="divide-y divide-line">
          {users.length ? users.map((user) => <UserRow key={user.id} user={user} />) : (
            <li className="px-5 py-10 text-center text-sm text-muted">No users match this search and filter.</li>
          )}
        </ul>
      </section>
    </div>
  );
}

function FilmsTab({ data }: { data: LoopBusiness }) {
  const live = data.films.filter((f) => f.published);
  const notLive = data.films.filter((f) => !f.published);
  const maxFilmRevenue = Math.max(1, ...data.films.map((f) => f.rentalRevenuePaise));
  const totalFilmRevenue = data.films.reduce((sum, f) => sum + f.rentalRevenuePaise, 0);
  const renderFilm = (film: LoopBusiness["films"][number]) => {
    const completion = completionPct(film);
    return (
      <article key={film.id} className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h4 className="font-display text-base font-semibold">{film.title}</h4>
            <p className="mt-0.5 text-xs text-muted">
              {[film.language, film.year].filter(Boolean).join(" · ")}
              {" · "}
              <span className={film.published ? "font-semibold text-accent" : ""}>{film.published ? "● Live on Loop" : "Not published"}</span>
              {totalFilmRevenue > 0 ? ` · ${pct(film.rentalRevenuePaise, totalFilmRevenue)}% of film revenue` : ""}
            </p>
          </div>
          <p className="text-right">
            <strong className="block font-display text-2xl tabular-nums">{money(film.rentalRevenuePaise)}</strong>
            <span className="text-xs text-muted">
              {film.rentals} rentals · {film.activeRentals} active
              {film.activePaidRentals !== undefined ? ` (${film.activePaidRentals} paid · ${film.activePromoRentals ?? 0} voucher)` : ""}
              {film.expiredRentals !== undefined ? ` · ${film.expiredRentals} expired` : ""}
              {(film.rentalRevenueUnknownCount ?? 0) > 0 ? ` · ${film.rentalRevenueUnknownCount} amount unverified` : ""}
            </span>
          </p>
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-elevated" role="img" aria-label={`${film.title} rental revenue ${money(film.rentalRevenuePaise)}`}>
          <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.max(2, (film.rentalRevenuePaise / maxFilmRevenue) * 100)}%` }} />
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-center sm:grid-cols-4">
          <Stat label="Viewers" value={String(film.uniqueViewers)} detail={film.startedViewers !== undefined ? `started ${film.startedViewers} · renters ${film.renters ?? 0}` : undefined} />
          <Stat label="Position reached" value={streamTime(film.streamingSeconds)} detail="resume-based, not minutes watched" />
          <Stat label="Completed" value={String(film.completions)} detail={completion !== null ? `${completion}% of starters` : "completion % unavailable"} />
          <Stat label="My List saves" value={film.watchlistSaves !== null ? String(film.watchlistSaves) : "—"} detail={film.watchlistSaves === null ? "unavailable" : undefined} />
        </dl>
        <p className="mt-3 text-xs text-muted">Repeat viewers: unavailable — playback sessions are not tracked yet (heartbeat design ready, migration not applied).</p>
      </article>
    );
  };
  return (
    <section aria-label="Film analytics" className="overflow-hidden rounded-3xl border border-line bg-surface">
      <div className="border-b border-line p-5">
        <h3 className="font-display text-lg font-semibold">Film analytics</h3>
        <p className="text-xs text-muted">Per film: revenue, rentals, viewers, completion, My List saves and position reached.</p>
      </div>
      <div className="divide-y divide-line">
        {live.length ? live.map(renderFilm) : <p className="p-5 text-sm text-muted">No live Loop titles yet.</p>}
      </div>
      {notLive.length ? (
        <details className="border-t border-line">
          <summary className="min-h-11 cursor-pointer px-5 py-3 text-sm font-semibold">Not live yet ({notLive.length})</summary>
          <div className="divide-y divide-line border-t border-line">{notLive.map(renderFilm)}</div>
        </details>
      ) : null}
    </section>
  );
}

function SubscriptionsTab({ data }: { data: LoopBusiness }) {
  const t = data.totals;
  const rentals = rentalStates(t);
  const due = renewalDue(data.users, Date.now(), 14);
  return (
    <div className="space-y-5">
      <section aria-label="Plans" className="grid gap-3 sm:grid-cols-2">
        {data.planSummary.map((plan) => (
          <article key={plan.planKey} className="rounded-3xl border border-line bg-surface p-5">
            <h3 className="font-display text-lg font-semibold">{plan.label} plan</h3>
            <p className="mt-1 font-display text-3xl font-semibold tabular-nums">{money(plan.revenuePaise)}</p>
            <p className="text-xs text-muted">gross plan revenue</p>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-center">
              <Stat label="Sold (paid)" value={String(plan.sold)} />
              <Stat label="Voucher granted" value={String(plan.promoGranted)} />
              <Stat label="Active paid" value={plan.activePaid === undefined ? "—" : String(plan.activePaid)} detail={plan.activePaid === undefined ? "split unavailable" : undefined} />
              <Stat label="Active voucher" value={plan.activeVoucher === undefined ? "—" : String(plan.activeVoucher)} detail={plan.activeVoucher === undefined ? "split unavailable" : undefined} />
              <Stat label="Expired" value={plan.expired === undefined ? "—" : String(plan.expired)} />
              <Stat label="Refunded/revoked" value={plan.refunded === undefined ? "—" : String(plan.refunded)} />
            </dl>
            {plan.sold === 0 ? <p className="mt-3 text-sm text-muted">No paid {plan.label} plan sold yet — the first sale will appear here.</p> : null}
          </article>
        ))}
      </section>
      <section aria-label="Rentals" className="rounded-3xl border border-line bg-surface p-5">
        <h3 className="font-display text-lg font-semibold">Rentals — purchase, active, expired</h3>
        <p className="text-xs leading-5 text-muted">
          Purchased counts captured rental payments. Active/expired count current 48-hour entitlement rows
          (a re-rental replaces the row), split paid vs voucher — the three numbers are separate bases, not
          parts of one total.
        </p>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-center sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Purchased (paid)" value={String(rentals.purchased)} />
          <Stat label="Active now" value={String(rentals.active)} />
          <Stat label="Active paid" value={rentals.activePaid === null ? "—" : String(rentals.activePaid)} />
          <Stat label="Active voucher" value={rentals.activePromo === null ? "—" : String(rentals.activePromo)} />
          <Stat label="Expired" value={rentals.expired === null ? "—" : String(rentals.expired)} detail={rentals.expired === null ? "unavailable" : undefined} />
          <Stat label="Refunded" value={rentals.refunded === null ? "—" : String(rentals.refunded)} />
        </dl>
        <p className="mt-3 text-sm text-muted">
          Voucher redemptions: {t.promoRedemptions === null ? "unavailable" : t.promoRedemptions} · Voucher rental rows: {rentals.promo === null ? "unavailable" : rentals.promo}
        </p>
      </section>
      <section aria-label="Renewal due" className="rounded-3xl border border-line bg-surface p-5">
        <h3 className="font-display text-lg font-semibold">Renewal due within 14 days</h3>
        {due.length ? (
          <ul className="mt-3 space-y-2 text-sm">
            {due.map((u) => (
              <li key={u.id} className="flex flex-wrap justify-between gap-2">
                <span className="min-w-0 truncate font-medium">{u.name}{u.email ? ` · ${u.email}` : ""}</span>
                <span className="text-muted">{u.planSource === "paid" ? "Paid" : u.planSource === "voucher" ? "Voucher" : "Plan"} until {date(u.planExpiresAt)}</span>
              </li>
            ))}
          </ul>
        ) : <p className="mt-2 text-sm text-muted">No renewals due within 14 days.</p>}
      </section>
    </div>
  );
}

function RevenueTab({ data, payments, paymentsCapped }: { data: LoopBusiness; payments: LoopBusinessPayment[]; paymentsCapped: boolean }) {
  const t = data.totals;
  const [period, setPeriod] = useState<SeriesPeriod>("day");
  const [filter, setFilter] = useState<"all" | "subscription" | "rental" | "voucher" | "failed" | "refunded">("all");
  const buckets = revenueSeries(payments, period);
  const recon = reconciliation(payments);
  const shown = payments.filter((p) => {
    if (filter === "all") return true;
    if (filter === "voucher") return p.promo || p.status === "voucher";
    if (filter === "failed" || filter === "refunded") return p.status === filter;
    return p.type === filter && !p.promo;
  });
  const shownCaptured = shown.filter((p) => !p.promo && p.amountPaise !== null && (p.status === undefined || p.status === "captured"))
    .reduce((sum, p) => sum + (p.amountPaise ?? 0), 0);
  return (
    <div className="space-y-5">
      <section aria-label="Revenue summary" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Gross total" value={money(t.totalRevenuePaise)} detail="Captured, before fees/refunds/tax" />
        <Kpi label="Plans" value={money(t.subscriptionRevenuePaise)} detail={`${t.subscriptionsSold} paid sold · voucher plans ₹0`} />
        <Kpi label="Rentals" value={money(t.rentalRevenuePaise)} detail={`${t.rentals} purchased${(t.rentalRevenueUnknownCount ?? 0) > 0 ? ` · ${t.rentalRevenueUnknownCount} amount unverified` : ""}`} />
        <Kpi label="Revenue / user" value={t.users ? money(Math.round(t.totalRevenuePaise / t.users)) : "—"} detail="Gross per registered user" />
      </section>
      <section aria-label="Revenue series" className="rounded-3xl border border-line bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-lg font-semibold">Gross revenue series</h3>
            <p className="text-xs text-muted">
              Captured payments only, Asia/Kolkata buckets.{paymentsCapped ? " From the last 50 payments shown — full ledger unavailable from Loop yet." : " From the full payments list."}
            </p>
          </div>
          <div className="flex gap-2" role="group" aria-label="Series period">
            {(["day", "week", "month"] as SeriesPeriod[]).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setPeriod(value)}
                aria-pressed={period === value}
                className={`min-h-10 rounded-full border px-4 text-sm font-semibold capitalize transition ${period === value ? "border-accent bg-accent text-white" : "border-line text-muted hover:border-accent hover:text-fg"}`}
              >
                {value === "day" ? "Daily" : value === "week" ? "Weekly" : "Monthly"}
              </button>
            ))}
          </div>
        </div>
        {shouldShowChart(buckets) ? <RevenueChart buckets={buckets} /> : (
          <p className="mt-4 text-sm text-muted">
            {buckets.length
              ? `Revenue so far sits in ${buckets.length} ${period} bucket${buckets.length === 1 ? "" : "s"} (${buckets.map((b) => `${b.key}: ${money(b.totalPaise)}`).join(" · ")}). The chart appears after payments on 3+ ${period}s.`
              : "No captured revenue yet — the chart appears after the first payments."}
          </p>
        )}
      </section>
      <section aria-label="Payment reconciliation" className="overflow-hidden rounded-3xl border border-line bg-surface">
        <div className="border-b border-line p-5">
          <h3 className="font-display text-lg font-semibold">Payment reconciliation</h3>
          <p className="text-xs leading-5 text-muted">
            {recon.capturedCount} captured · {money(recon.capturedPaise)} shown
            {paymentsCapped ? " (last 50 payments only)" : ""} · {recon.voucherCount} voucher · {recon.failedCount} failed · {recon.refundedCount} refunded
            {recon.unknownAmountCount > 0 ? ` · ${recon.unknownAmountCount} amount unverified` : ""}.
            {" "}Sum of shown captured rows: {money(shownCaptured)}.
          </p>
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Filter payments">
            {([
              ["all", "All"], ["subscription", "Plans"], ["rental", "Rentals"],
              ["voucher", "Voucher"], ["failed", "Failed"], ["refunded", "Refunded"],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setFilter(value)}
                aria-pressed={filter === value}
                className={`min-h-10 rounded-full border px-4 text-sm font-semibold transition ${filter === value ? "border-accent bg-accent text-white" : "border-line text-muted hover:border-accent hover:text-fg"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <ul className="divide-y divide-line">
          {shown.length ? shown.map((payment) => <PaymentRow key={`${payment.type}-${payment.id}-${payment.status ?? ""}`} payment={payment} />) : (
            <li className="px-5 py-10 text-center text-sm text-muted">No payments in this filter.</li>
          )}
        </ul>
      </section>
      <section aria-label="Fees refunds settlements" className="rounded-3xl border border-line bg-surface p-5">
        <h3 className="font-display text-lg font-semibold">Fees, refunds, net & settlements</h3>
        <dl className="mt-4 grid gap-3 text-center sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            label="Razorpay fees"
            value={recon.feePaise === null ? "Not verified yet" : money(recon.feePaise)}
            detail={recon.feePaise === null ? "no fee in stored payment rows yet" : `from stored rows, coverage ${recon.feeCoverage}`}
          />
          <Stat
            label="Tax on fees"
            value={recon.taxPaise === null ? "Not verified yet" : money(recon.taxPaise)}
            detail={recon.taxPaise === null ? "no tax in stored payment rows yet" : `from stored rows, coverage ${recon.taxCoverage}`}
          />
          <Stat
            label="Refunds"
            value={t.refundedPayments === undefined ? "Not verified yet" : `${t.refundedPayments} · ${t.refundedPaise === null || t.refundedPaise === undefined ? "amount unverified" : money(t.refundedPaise)}`}
            detail="refunded plans/rentals excluded from gross above"
          />
          <Stat label="Net revenue" value="Not verified yet" detail="needs complete fees + refunds first" />
        </dl>
        <div className="mt-4 space-y-2 text-sm leading-6 text-muted">
          <p>
            <strong className="text-fg">Rights-holder / Loop share:</strong> not shown here yet. The split must come
            from the approved rights grant for each title (never a hardcoded percentage) joined to verified Loop
            payment rows — that join is not verified yet, so no share amount is booked or displayed.
          </p>
          <p>
            <strong className="text-fg">Razorpay settlement to bank:</strong> not verified yet — no settlement
            id/UTR data is connected. Next verification step: founder shares a Razorpay dashboard settlement
            screenshot/export (settlement id, amount, date, UTR) for the rental payments above; then fees, net
            and settlement status can be reconciled row by row.
          </p>
          <p>
            <strong className="text-fg">Settlement to rights holder:</strong> reconciliation required — no payout
            is initiated from this dashboard.
          </p>
        </div>
      </section>
    </div>
  );
}

function ReportsTab({ data, payments, paymentsCapped }: { data: LoopBusiness; payments: LoopBusinessPayment[]; paymentsCapped: boolean }) {
  const [days, setDays] = useState<1 | 7 | 30 | 0>(0);
  const cutoff = days === 0 ? 0 : Date.now() - days * 86_400_000;
  const periodPayments = payments.filter((p) => !p.at || new Date(p.at).getTime() >= cutoff);
  const periodUsers = data.users.filter((u) => !u.joinedAt || new Date(u.joinedAt).getTime() >= cutoff);
  const recon = reconciliation(periodPayments);
  const buckets = revenueSeries(periodPayments, "day");
  const topFilm = data.films.slice().sort((a, b) => b.rentalRevenuePaise - a.rentalRevenuePaise)[0];
  const download = (name: string, csv: string) => {
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
  };
  const stamp = new Date().toISOString().slice(0, 10);
  return (
    <div className="space-y-5">
      <section aria-label="Report period" className="rounded-3xl border border-line bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-lg font-semibold">Reports & analytics</h3>
            <p className="text-xs text-muted">
              {paymentsCapped ? "Payments basis: last 50 payments shown. " : "Payments basis: full payments list. "}
              Users basis: all registered users.
            </p>
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Report period">
            {([[1, "Today"], [7, "7 days"], [30, "30 days"], [0, "All"]] as const).map(([value, label]) => (
              <button
                key={label}
                type="button"
                onClick={() => setDays(value)}
                aria-pressed={days === value}
                className={`min-h-10 rounded-full border px-4 text-sm font-semibold transition ${days === value ? "border-accent bg-accent text-white" : "border-line text-muted hover:border-accent hover:text-fg"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-center sm:grid-cols-4">
          <Stat label="Gross captured" value={money(recon.capturedPaise)} detail={`${recon.capturedCount} payments`} />
          <Stat label="New users" value={String(periodUsers.length)} />
          <Stat label="Failed payments" value={String(recon.failedCount)} />
          <Stat label="Top film" value={topFilm ? topFilm.title : "—"} detail={topFilm ? money(topFilm.rentalRevenuePaise) : undefined} />
        </dl>
        {shouldShowChart(buckets) ? <RevenueChart buckets={buckets} /> : (
          <p className="mt-4 text-sm text-muted">Revenue chart appears after captured payments on 3+ days in this period.</p>
        )}
      </section>
      <section aria-label="CSV downloads" className="rounded-3xl border border-line bg-surface p-5">
        <h3 className="font-display text-lg font-semibold">Download CSV</h3>
        <p className="mt-1 text-xs leading-5 text-muted">
          Generated in your browser from the data on this page — no server, no cost. Users/payments CSVs contain
          personal data (names, emails, mobiles); keep them private.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={() => download(`loop-users-${stamp}.csv`, usersCsv(data.users))} className="min-h-11 rounded-full bg-fg px-5 text-sm font-semibold text-bg">
            Users CSV ({data.users.length})
          </button>
          <button type="button" onClick={() => download(`loop-payments-${stamp}.csv`, paymentsCsv(payments))} className="min-h-11 rounded-full bg-fg px-5 text-sm font-semibold text-bg">
            Payments CSV ({payments.length})
          </button>
          <button type="button" onClick={() => download(`loop-films-${stamp}.csv`, filmsCsv(data.films))} className="min-h-11 rounded-full bg-fg px-5 text-sm font-semibold text-bg">
            Films CSV ({data.films.length})
          </button>
        </div>
      </section>
    </div>
  );
}

function RevenueChart({ buckets }: { buckets: RevenueBucket[] }) {
  const max = Math.max(1, ...buckets.map((b) => b.totalPaise));
  return (
    <div className="mt-4">
      <div
        className="flex h-32 items-end gap-1"
        role="img"
        aria-label={`Revenue chart: ${buckets.map((b) => `${b.key} ${money(b.totalPaise)}`).join(", ")}`}
      >
        {buckets.map((bucket) => (
          <div key={bucket.key} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1">
            <span className="text-[10px] font-semibold tabular-nums text-muted">{bucket.totalPaise === max ? money(bucket.totalPaise) : ""}</span>
            <div className="flex w-full max-w-10 flex-col justify-end overflow-hidden rounded-t-lg" style={{ height: `${Math.max(4, (bucket.totalPaise / max) * 100)}%` }}>
              <span className="block bg-sky-500" style={{ height: `${bucket.totalPaise ? (bucket.rentalPaise / bucket.totalPaise) * 100 : 0}%` }} />
              <span className="block flex-1 bg-accent" />
            </div>
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-1 text-[10px] text-muted">
        {buckets.map((bucket, index) => (
          <span key={bucket.key} className="min-w-0 flex-1 truncate text-center">
            {index === 0 || index === buckets.length - 1 || index === Math.floor(buckets.length / 2) ? bucket.key.slice(5) : ""}
          </span>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted"><span className="font-semibold text-accent">■</span> Plans · <span className="font-semibold text-sky-500">■</span> Rentals</p>
    </div>
  );
}

function PaymentRow({ payment }: { payment: LoopBusinessPayment }) {
  const status = payment.status ?? (payment.promo ? "voucher" : "captured");
  return (
    <li className="flex items-center gap-3 px-5 py-4">
      <span aria-hidden="true" className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-bold ${payment.promo ? "bg-accent/10 text-accent" : "bg-elevated"}`}>
        {payment.promo ? "🎁" : payment.type === "rental" ? "▶" : "◆"}
      </span>
      <div className="min-w-0 flex-1">
        <strong className="block truncate text-sm">{payment.label}</strong>
        <span className="block truncate text-xs text-muted">
          {payment.userName}{payment.userEmail ? ` · ${payment.userEmail}` : ""} · {dateTime(payment.at)}
          {" · "}{status}{payment.promo ? " · Welcome voucher" : ` · ${payment.id}`}
          {typeof payment.feePaise === "number" ? ` · fee ${money(payment.feePaise)}` : ""}
          {typeof payment.refundedPaise === "number" ? ` · refunded ${money(payment.refundedPaise)}` : ""}
        </span>
      </div>
      <strong className="shrink-0 tabular-nums">{payment.amountPaise === null ? "— unverified" : money(payment.amountPaise)}</strong>
    </li>
  );
}

function UserRow({ user }: { user: LoopBusinessUser }) {
  const status = loopStuckStatus(user);
  return (
    <li className="px-5 py-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent/10 font-display text-sm font-bold text-accent">
          {initials(user.name)}
        </span>
        <div className="min-w-0 flex-1 basis-48">
          <strong className="block truncate">{user.name}</strong>
          <span className="block truncate text-xs text-muted">
            {user.email ?? "No email"}{user.phone ? ` · ${user.phone}` : " · mobile not added"}
            {user.profileComplete ? "" : " · profile incomplete"}
          </span>
        </div>
        <div className="shrink-0">
          {user.planActive ? (
            <span className="inline-flex rounded-full bg-accent/10 px-3 py-1.5 text-xs font-semibold text-accent">
              ✓ {user.planKey === "sub_1y" ? "1 Year" : "3 Months"}
              {user.planSource ? ` · ${user.planSource === "paid" ? "Paid" : "Voucher"}` : ""} · until {date(user.planExpiresAt)}
            </span>
          ) : (
            <span className="inline-flex rounded-full bg-elevated px-3 py-1.5 text-xs font-semibold text-muted">
              {user.planKey ? "Plan expired" : "No plan"}
              {user.voucherRedeemed === false ? " · voucher waiting" : user.voucherRedeemed ? " · voucher redeemed" : ""}
            </span>
          )}
        </div>
        <dl className="grid shrink-0 grid-cols-3 gap-4 text-right sm:gap-6">
          <div>
            <dt className="text-[11px] uppercase tracking-wide text-muted">Rentals</dt>
            <dd className="font-semibold tabular-nums">{user.rentals}</dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase tracking-wide text-muted">Paid</dt>
            <dd className="font-semibold tabular-nums">{money(user.paidPaise)}</dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase tracking-wide text-muted">Position reached</dt>
            <dd className="font-semibold tabular-nums">{streamTime(user.streamingSeconds)}</dd>
          </div>
        </dl>
      </div>
      <p className="mt-3 flex flex-wrap items-center gap-2">
        <span className={`inline-flex rounded-full px-3 py-1.5 text-xs font-bold ${status.tone === "done" ? "bg-accent text-white" : status.tone === "progress" ? "bg-accent/15 text-accent" : "bg-elevated text-fg"}`}>
          {status.label}
        </span>
        <span className="text-xs leading-5 text-muted">{status.detail}</span>
      </p>
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <span>Joined <strong className="font-semibold text-fg">{date(user.joinedAt)}</strong></span>
        <span>Last sign-in <strong className="font-semibold text-fg">{user.lastSignInAt ? `${dateTime(user.lastSignInAt)} (${ago(user.lastSignInAt)})` : "never recorded"}</strong></span>
        <span>Last streamed <strong className="font-semibold text-fg">{user.lastStreamedAt ? `${dateTime(user.lastStreamedAt)} (${ago(user.lastStreamedAt)})` : "never"}</strong></span>
        {user.completedFilms > 0 ? <span>Completed <strong className="font-semibold text-fg">{user.completedFilms} film{user.completedFilms === 1 ? "" : "s"}</strong></span> : null}
        {user.lastRentalAt ? <span>Last rented <strong className="font-semibold text-fg">{dateTime(user.lastRentalAt)}</strong></span> : null}
        {user.voucherRedeemedAt ? <span>Voucher redeemed <strong className="font-semibold text-fg">{dateTime(user.voucherRedeemedAt)}</strong></span> : null}
        {(user.failedPayments ?? 0) > 0 ? <span>Failed payments <strong className="font-semibold text-fg">{user.failedPayments}</strong></span> : null}
      </p>
    </li>
  );
}

function Kpi({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <article className="rounded-3xl border border-line bg-surface p-5">
      <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">{label}</p>
      <p className="mt-1.5 font-display text-3xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-xs leading-5 text-muted">{detail}</p>
    </article>
  );
}

function Stat({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="rounded-2xl bg-elevated px-3 py-3">
      <dd className="font-display text-lg font-semibold tabular-nums">{value}</dd>
      <dt className="text-[11px] uppercase tracking-wide text-muted">{label}</dt>
      {detail ? <p className="mt-0.5 text-[11px] text-muted">{detail}</p> : null}
    </div>
  );
}
