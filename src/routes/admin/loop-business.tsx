import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { DeskHeader } from "@/components/bridge/ia-clarity";
import { getLoopBusiness, type LoopBusiness, type LoopBusinessUser } from "@/lib/bridge/loop-business";
import { loopStuckCounts, loopStuckStatus } from "@/lib/bridge/loop-business-stuck";

// Separate Loop Business page in Bridge (founder 2026-12-27): Loop users,
// subscriptions, payments, streaming time, film analytics and catalogue
// revenue in one Super Admin desk. Data is read live from Loop production
// through the signed endpoint; nothing here is estimated or fabricated.
// Redesign 2026-12-27 (founder: "redesign veno?"): one clear read —
// money first, then the funnel, then people, films and payments. Every
// figure is the same live data; only hierarchy and clarity changed.
// Stuck-at phase 0 (2026-12-27): per-user plain-language status derived
// from data already in the payload. Attempts are not tracked anywhere yet,
// so unknown reasons are labelled unknown, never invented.
export const Route = createFileRoute("/admin/loop-business")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: Page,
});

const money = (paise: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(paise / 100);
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

type UserFilter = "all" | "active" | "no-plan" | "rented" | "rented-not-watched";

const ago = (value: string | null) => {
  if (!value) return "never recorded";
  const minutes = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 60_000));
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
};

function Page() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => (
        <BridgeShell actor={actor} title="Loop Business">
          <DeskHeader
            desk="Loop Business"
            purpose="Crayons Loop users, subscriptions, payments, streaming time, film analytics and catalogue revenue — live from Loop production."
            whoNext="super_admin"
          />
          <LoopBusinessBody />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function LoopBusinessBody() {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<UserFilter>("all");
  const query = useQuery({
    queryKey: ["loop-business"],
    queryFn: () => getLoopBusiness(),
    staleTime: 30_000,
    retry: 1,
  });

  const users = useMemo(() => {
    const all = query.data?.users ?? [];
    const needle = search.trim().toLowerCase();
    return all.filter((u) => {
      if (filter === "active" && !u.planActive) return false;
      if (filter === "no-plan" && u.planKey) return false;
      if (filter === "rented" && u.rentals === 0) return false;
      if (filter === "rented-not-watched" && loopStuckStatus(u).stage !== "rented-not-watched") return false;
      if (!needle) return true;
      return [u.name, u.email ?? "", u.phone ?? ""].some((v) => v.toLowerCase().includes(needle));
    });
  }, [query.data, search, filter]);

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
  const maxFilmRevenue = Math.max(1, ...data.films.map((f) => f.rentalRevenuePaise));
  const rentedUsers = data.users.filter((u) => u.rentals > 0).length;
  const startedUsers = data.users.filter((u) => (u.streamingSeconds ?? 0) > 0).length;
  const voucherWaiting = data.users.filter((u) => !u.planActive && u.voucherRedeemed === false).length;
  const stuck = loopStuckCounts(data.users);
  const funnel = [
    { label: "Profiles created", value: t.profiles },
    // Counted from the same user list as the stuck-at labels below, so the
    // funnel and the per-user pills always agree.
    { label: "Active plan", value: data.users.filter((u) => u.planActive).length },
    { label: "Rented a film", value: rentedUsers },
    { label: "Started watching", value: startedUsers },
  ];
  const funnelMax = Math.max(1, t.profiles);

  return (
    <div className="space-y-5">
      {/* Money first: the one strip that answers "how is Loop doing?" */}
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
              {t.rentals} film rental{t.rentals === 1 ? "" : "s"} · {t.activeSubscribers} active subscriber{t.activeSubscribers === 1 ? "" : "s"} · {t.users} user{t.users === 1 ? "" : "s"}
              {" "}· Plans {money(t.subscriptionRevenuePaise)} · Rentals {money(t.rentalRevenuePaise)}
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
            {voucherWaiting > 0 ? (
              <p className="mt-2 text-xs opacity-80">
                Next action: {voucherWaiting} user{voucherWaiting === 1 ? "" : "s"} still to redeem the Welcome voucher
                {" "}(why not yet is not tracked — see each user below)
              </p>
            ) : null}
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

      {/* Four numbers that matter, then one quiet strip for the rest. */}
      <section aria-label="Loop totals" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Total users" value={String(t.users)} detail={`${t.profiles} profiles`} />
        <Kpi label="Active subscribers" value={String(t.activeSubscribers)} detail={`${t.subscriptionsSold} sold · ${t.promoSubscriptions} welcome voucher${t.promoRedemptions !== null ? ` · ${t.promoRedemptions} redemptions` : ""}`} />
        <Kpi label="Film rentals" value={String(t.rentals)} detail={`${t.activeRentals} active now · ₹99 / 48 hours`} />
        <Kpi label="Revenue / user" value={t.users ? money(Math.round(t.totalRevenuePaise / t.users)) : "—"} detail="Gross, before fees and tax" />
      </section>
      <section aria-label="Loop catalogue and streaming" className="flex flex-wrap gap-x-6 gap-y-2 rounded-3xl border border-line bg-surface px-5 py-4 text-sm">
        <span><strong className="tabular-nums">{t.publishedTitles} live</strong> <span className="text-muted">of {t.catalogueTitles} catalogue titles</span></span>
        <span><strong className="tabular-nums">{streamTime(t.streamingSeconds)}</strong> <span className="text-muted">streaming recorded{data.streamingAvailable ? " · position reached, from 27 Dec tracking" : " · watch-progress not applied yet"}</span></span>
        {data.planSummary.map((plan) => (
          <span key={plan.planKey}>
            <strong>{plan.label}</strong>{" "}
            <span className="text-muted">{plan.active} active · {plan.sold} sold · {plan.promoGranted} voucher · {money(plan.revenuePaise)}</span>
          </span>
        ))}
      </section>

      {/* Funnel: where users stop, at a glance. */}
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
        <p className="mt-3 text-xs leading-5 text-muted">
          Stuck-at counts above count the {stuck.total} listed user{stuck.total === 1 ? "" : "s"} and match the status
          pill on each user card. Voucher views/tries, checkout attempts, Watch presses and playback errors are not
          tracked yet, so a stuck reason can honestly read “unknown”.
        </p>
      </section>

      {/* People: one card per user, filterable, no wide table to scroll. */}
      <section aria-label="Loop users" className="overflow-hidden rounded-3xl border border-line bg-surface">
        <div className="border-b border-line p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-lg font-semibold">Users</h3>
              <p className="text-xs text-muted">{users.length} of {data.users.length} shown · where each person is stuck, plan, payment and streaming</p>
            </div>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search name, email, mobile…"
              aria-label="Search Loop users"
              className="min-h-11 w-full rounded-full border border-line bg-bg px-4 text-sm outline-none focus:border-accent sm:w-72"
            />
          </div>
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Filter users">
            {([
              ["all", "All users"],
              ["active", "Active plan"],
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
          </div>
        </div>
        <ul className="divide-y divide-line">
          {users.length ? users.map((user) => <UserRow key={user.id} user={user} />) : (
            <li className="px-5 py-10 text-center text-sm text-muted">No users match this search and filter.</li>
          )}
        </ul>
      </section>

      {/* Films */}
      <section aria-label="Film analytics and catalogue revenue" className="overflow-hidden rounded-3xl border border-line bg-surface">
        <div className="border-b border-line p-5">
          <h3 className="font-display text-lg font-semibold">Film analytics & catalogue revenue</h3>
          <p className="text-xs text-muted">Per film: rentals, gross rental revenue, viewers, streaming, completions and My List saves.</p>
        </div>
        <div className="divide-y divide-line">
          {data.films.length ? data.films.map((film) => (
            <article key={film.id} className="p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h4 className="font-display text-base font-semibold">{film.title}</h4>
                  <p className="mt-0.5 text-xs text-muted">
                    {[film.language, film.year].filter(Boolean).join(" · ")}
                    {" · "}
                    <span className={film.published ? "font-semibold text-accent" : ""}>{film.published ? "● Live on Loop" : "Not published"}</span>
                  </p>
                </div>
                <p className="text-right">
                  <strong className="block font-display text-2xl tabular-nums">{money(film.rentalRevenuePaise)}</strong>
                  <span className="text-xs text-muted">{film.rentals} rentals · {film.activeRentals} active</span>
                </p>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-elevated" role="img" aria-label={`${film.title} rental revenue ${money(film.rentalRevenuePaise)}`}>
                <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.max(2, (film.rentalRevenuePaise / maxFilmRevenue) * 100)}%` }} />
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-3 text-center sm:grid-cols-4">
                <Stat label="Viewers" value={String(film.uniqueViewers)} detail={film.startedViewers !== undefined ? `started ${film.startedViewers} · renters ${film.renters ?? 0}` : undefined} />
                <Stat label="Streaming" value={streamTime(film.streamingSeconds)} />
                <Stat label="Completed" value={String(film.completions)} />
                <Stat label="My List saves" value={film.watchlistSaves !== null ? String(film.watchlistSaves) : "—"} />
              </dl>
            </article>
          )) : <p className="p-5 text-sm text-muted">No Loop catalogue titles yet.</p>}
        </div>
      </section>

      {/* Payments */}
      <section aria-label="Recent payments" className="overflow-hidden rounded-3xl border border-line bg-surface">
        <div className="border-b border-line p-5">
          <h3 className="font-display text-lg font-semibold">Recent payments</h3>
          <p className="text-xs text-muted">Captured plan and rental payments. Welcome-voucher grants show ₹0 and never count as revenue.</p>
        </div>
        <ul className="divide-y divide-line">
          {data.recentPayments.length ? data.recentPayments.map((payment) => (
            <li key={payment.type + payment.id} className="flex items-center gap-3 px-5 py-4">
              <span aria-hidden="true" className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-bold ${payment.promo ? "bg-accent/10 text-accent" : "bg-elevated"}`}>
                {payment.promo ? "🎁" : payment.type === "rental" ? "▶" : "◆"}
              </span>
              <div className="min-w-0 flex-1">
                <strong className="block truncate text-sm">{payment.label}</strong>
                <span className="block truncate text-xs text-muted">
                  {payment.userName}{payment.userEmail ? ` · ${payment.userEmail}` : ""} · {dateTime(payment.at)}
                  {payment.promo ? " · Welcome voucher" : ` · ${payment.id}`}
                </span>
              </div>
              <strong className="shrink-0 tabular-nums">{money(payment.amountPaise)}</strong>
            </li>
          )) : (
            <li className="px-5 py-10 text-center text-sm text-muted">No payments yet.</li>
          )}
        </ul>
        <p className="border-t border-line px-5 py-3 text-xs leading-5 text-muted">
          Gross figures before Razorpay fees, refunds, chargebacks and tax. Streaming time is the resume position reached
          per film, so rewatches are not double counted.
          {!data.streamingAvailable ? " Streaming time starts recording once the Loop watch-progress migration is applied in Supabase." : ""}
        </p>
      </section>
    </div>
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
              ✓ {user.planKey === "sub_1y" ? "1 Year" : "3 Months"} · until {date(user.planExpiresAt)}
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
            <dt className="text-[11px] uppercase tracking-wide text-muted">Streaming</dt>
            <dd className="font-semibold tabular-nums">{streamTime(user.streamingSeconds)}</dd>
          </div>
        </dl>
      </div>
      {/* Stuck-at: the one line that says where this person currently stands. */}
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
