import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { DeskHeader } from "@/components/bridge/ia-clarity";
import { getLoopBusiness, type LoopBusiness } from "@/lib/bridge/loop-business";

// Separate Loop Business page in Bridge (founder 2026-12-27): Loop users,
// subscriptions, payments, streaming time, film analytics and catalogue
// revenue in one Super Admin desk. Data is read live from Loop production
// through the signed endpoint; nothing here is estimated or fabricated.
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
  const query = useQuery({
    queryKey: ["loop-business"],
    queryFn: () => getLoopBusiness(),
    staleTime: 30_000,
    retry: 1,
  });

  const users = useMemo(() => {
    const all = query.data?.users ?? [];
    const needle = search.trim().toLowerCase();
    if (!needle) return all;
    return all.filter((u) =>
      [u.name, u.email ?? "", u.phone ?? ""].some((v) => v.toLowerCase().includes(needle)),
    );
  }, [query.data, search]);

  if (query.isPending) {
    return <p className="rounded-2xl border border-line bg-surface p-5 text-sm text-muted">Loading Loop users, revenue and streaming…</p>;
  }
  if (query.isError || !query.data) {
    return (
      <div className="rounded-2xl border border-line bg-surface p-5">
        <h2 className="font-display text-xl font-semibold">Loop business data unavailable</h2>
        <p className="mt-2 text-sm text-muted">
          Bridge could not read Loop production just now. No figures are shown rather than wrong figures.
        </p>
        <button type="button" onClick={() => void query.refetch()} className="mt-3 rounded-full border border-line px-4 py-2 text-sm font-semibold">
          Try again
        </button>
      </div>
    );
  }

  const data: LoopBusiness = query.data;
  const t = data.totals;
  const maxFilmRevenue = Math.max(1, ...data.films.map((f) => f.rentalRevenuePaise));

  return (
    <div className="space-y-6">
      <section aria-label="Loop totals" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Total users" value={String(t.users)} detail={`${t.profiles} profiles · ${t.activeSubscribers} active subscribers`} />
        <Kpi label="Total revenue (gross)" value={money(t.totalRevenuePaise)} detail={`Plans ${money(t.subscriptionRevenuePaise)} · Rentals ${money(t.rentalRevenuePaise)}`} />
        <Kpi label="Subscriptions" value={String(t.activeSubscribers) + " active"} detail={`${t.subscriptionsSold} sold · ${t.promoSubscriptions} welcome voucher${t.promoRedemptions !== null ? ` · ${t.promoRedemptions} redemptions` : ""}`} />
        <Kpi label="Film rentals" value={String(t.rentals)} detail={`${t.activeRentals} active now · ₹99 / 48 hours`} />
        <Kpi label="Streaming time" value={streamTime(t.streamingSeconds)} detail={data.streamingAvailable ? "Position reached · records from next play after 27 Dec tracking fix" : "Watch-progress table not applied yet"} />
        <Kpi label="Catalogue" value={String(t.publishedTitles) + " live"} detail={`${t.catalogueTitles} titles in Loop projection`} />
        <Kpi label="Revenue / user" value={t.users ? money(Math.round(t.totalRevenuePaise / t.users)) : "—"} detail="Gross, before fees and tax" />
        <Kpi label="Updated" value={dateTime(data.generatedAt)} detail="Live read from Loop production" />
      </section>

      <section aria-label="Subscriptions by plan" className="grid gap-3 sm:grid-cols-2">
        {data.planSummary.map((plan) => (
          <article key={plan.planKey} className="rounded-2xl border border-line bg-surface p-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-display text-lg font-semibold">{plan.label} plan</h3>
              <span className="rounded-full bg-accent/10 px-2.5 py-1 text-xs font-semibold text-accent">{plan.active} active</span>
            </div>
            <p className="mt-2 text-sm text-muted">
              {plan.sold} sold · {plan.promoGranted} voucher · Revenue <strong className="text-fg">{money(plan.revenuePaise)}</strong>
            </p>
          </article>
        ))}
      </section>

      <section aria-label="Loop users" className="overflow-hidden rounded-2xl border border-line bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
          <div>
            <h3 className="font-display text-lg font-semibold">Users</h3>
            <p className="text-xs text-muted">Name · mobile no. · email · plan · payment · streaming time</p>
          </div>
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search name, email, mobile…"
            aria-label="Search Loop users"
            className="min-h-11 w-full rounded-full border border-line bg-bg px-4 text-sm sm:w-72"
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-left text-sm">
            <thead className="bg-elevated text-xs text-muted">
              <tr>
                <th className="px-4 py-3 font-semibold">User</th>
                <th className="px-4 py-3 font-semibold">Mobile no.</th>
                <th className="px-4 py-3 font-semibold">Email</th>
                <th className="px-4 py-3 font-semibold">Plan</th>
                <th className="px-4 py-3 text-right font-semibold">Rentals</th>
                <th className="px-4 py-3 text-right font-semibold">Paid</th>
                <th className="px-4 py-3 text-right font-semibold">Streaming</th>
                <th className="px-4 py-3 font-semibold">Last streamed</th>
              </tr>
            </thead>
            <tbody>
              {users.length ? users.map((user) => (
                <tr key={user.id} className="border-t border-line">
                  <td className="px-4 py-3">
                    <strong className="block">{user.name}</strong>
                    <span className="text-xs text-muted">Joined {date(user.joinedAt)}</span>
                  </td>
                  <td className="px-4 py-3 tabular-nums">{user.phone ?? "Not added"}</td>
                  <td className="px-4 py-3">{user.email ?? "—"}</td>
                  <td className="px-4 py-3">
                    {user.planActive ? (
                      <span className="rounded-full bg-accent/10 px-2.5 py-1 text-xs font-semibold text-accent">
                        {user.planKey === "sub_1y" ? "1 Year" : "3 Months"} · until {date(user.planExpiresAt)}
                      </span>
                    ) : (
                      <span className="text-muted">
                        {user.planKey ? "Expired" : "No plan"}
                        {user.voucherRedeemed === false ? " · voucher not redeemed yet" : user.voucherRedeemed ? " · voucher redeemed" : ""}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{user.rentals}</td>
                  <td className="px-4 py-3 text-right font-semibold tabular-nums">{money(user.paidPaise)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{streamTime(user.streamingSeconds)}</td>
                  <td className="px-4 py-3 text-muted">{dateTime(user.lastStreamedAt)}</td>
                </tr>
              )) : (
                <tr><td colSpan={8} className="px-4 py-8 text-center text-muted">No users match this search.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-label="Film analytics and catalogue revenue" className="overflow-hidden rounded-2xl border border-line bg-surface">
        <div className="border-b border-line p-4">
          <h3 className="font-display text-lg font-semibold">Film analytics & catalogue revenue</h3>
          <p className="text-xs text-muted">Per film: rentals, gross rental revenue, viewers, streaming time, completions and My List saves.</p>
        </div>
        <div className="divide-y divide-line">
          {data.films.length ? data.films.map((film) => (
            <article key={film.id} className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h4 className="font-display text-base font-semibold">{film.title}</h4>
                  <p className="text-xs text-muted">
                    {[film.language, film.year, film.published ? "Live on Loop" : "Not published"].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <p className="text-right">
                  <strong className="block tabular-nums">{money(film.rentalRevenuePaise)}</strong>
                  <span className="text-xs text-muted">{film.rentals} rentals · {film.activeRentals} active</span>
                </p>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-elevated" role="img" aria-label={`${film.title} rental revenue ${money(film.rentalRevenuePaise)}`}>
                <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.max(2, film.rentalRevenuePaise / maxFilmRevenue * 100)}%` }} />
              </div>
              <p className="mt-2 text-xs text-muted">
                Viewers {film.uniqueViewers}
                {film.startedViewers !== undefined ? ` (started ${film.startedViewers} · renters ${film.renters ?? 0})` : ""}
                {" "}· Streaming {streamTime(film.streamingSeconds)} · Completed {film.completions}
                {film.watchlistSaves !== null ? ` · My List saves ${film.watchlistSaves}` : ""}
              </p>
            </article>
          )) : <p className="p-4 text-sm text-muted">No Loop catalogue titles yet.</p>}
        </div>
      </section>

      <section aria-label="Recent payments" className="overflow-hidden rounded-2xl border border-line bg-surface">
        <div className="border-b border-line p-4">
          <h3 className="font-display text-lg font-semibold">Recent payments</h3>
          <p className="text-xs text-muted">Captured plan and rental payments. Welcome-voucher grants show ₹0 and never count as revenue.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="bg-elevated text-xs text-muted">
              <tr>
                <th className="px-4 py-3 font-semibold">Payment</th>
                <th className="px-4 py-3 font-semibold">User</th>
                <th className="px-4 py-3 font-semibold">Date</th>
                <th className="px-4 py-3 text-right font-semibold">Amount</th>
              </tr>
            </thead>
            <tbody>
              {data.recentPayments.length ? data.recentPayments.map((payment) => (
                <tr key={payment.type + payment.id} className="border-t border-line">
                  <td className="px-4 py-3">
                    <strong className="block">{payment.label}</strong>
                    <span className="font-mono text-xs text-muted">{payment.promo ? "Welcome voucher" : payment.id}</span>
                  </td>
                  <td className="px-4 py-3">{payment.userName}<span className="block text-xs text-muted">{payment.userEmail ?? ""}</span></td>
                  <td className="px-4 py-3 text-muted">{dateTime(payment.at)}</td>
                  <td className="px-4 py-3 text-right font-semibold tabular-nums">{money(payment.amountPaise)}</td>
                </tr>
              )) : (
                <tr><td colSpan={4} className="px-4 py-8 text-center text-muted">No payments yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="border-t border-line px-4 py-3 text-xs text-muted">
          Gross figures before Razorpay fees, refunds, chargebacks and tax. Streaming time is the resume position reached
          per film, so rewatches are not double counted.
          {!data.streamingAvailable ? " Streaming time starts recording once the Loop watch-progress migration is applied in Supabase." : ""}
        </p>
      </section>
    </div>
  );
}

function Kpi({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <article className="rounded-2xl border border-line bg-surface p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 font-display text-2xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-muted">{detail}</p>
    </article>
  );
}
