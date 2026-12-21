import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listInvestorInvestments } from "@/lib/bridge/investor";
import { PrivateListings } from "@/components/bridge/private-listings";
import { PrimaryNextStep } from "@/components/bridge/ia-clarity";
import { NotificationsPanel } from "@/components/bridge/notifications-panel";
import { MappedTitlesForMe } from "@/components/bridge/invitations-desk";
import { RevenueCatalogue } from "@/components/bridge/revenue-catalogue";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/investor")({ component: Investor });

function Investor() {
  return (
    <RequireBridge allow="investor">
      {(actor) => (
        <BridgeShell actor={actor} title="Investor dashboard">
          <InvestorHome actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function InvestorHome({ actor }: { actor: BridgeActor }) {
  const userId = actor.userId;
  const [showPortfolio, setShowPortfolio] = useState(false);
  const [showOpportunities, setShowOpportunities] = useState(false);
  const cards = [
    { title: "Portfolio", description: "View investments assigned to this account.", active: true },
    { title: "Investment Opportunities", description: "Private listings for approved investors.", active: true },
    { title: "Financial Reports", description: "Verified financial reports are not connected yet.", active: false },
    { title: "Performance", description: "Performance analytics are not connected yet.", active: false },
    { title: "Documents", description: "Investor document workspace is not connected yet.", active: false },
  ];
  return (
    <div className="bridge-dashboard mx-auto max-w-6xl">
      <NotificationsPanel actor={actor} />
      <PrimaryNextStep title="Your next step" waitingOn="user"
        detail="Review opportunities mapped for you below. When you express interest it goes to Bridge; replies return in Notifications above."
        actionLabel="See opportunities" onAction={() => setShowOpportunities(true)} />
      <MappedTitlesForMe heading="Investment opportunities mapped for you" actor={actor} />
      <RevenueCatalogue audience="investor" />
      <section aria-label="Investor navigation" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => (
          <button key={card.title} type="button" disabled={!card.active} onClick={() => card.title === "Investment Opportunities" ? setShowOpportunities(true) : setShowPortfolio(true)}
            className="min-h-28 rounded-xl border border-line bg-surface p-4 text-left transition enabled:hover:border-accent disabled:cursor-not-allowed disabled:opacity-70">
            <strong>{card.title}</strong><p className="mt-1 text-sm text-muted">{card.description}</p>
          </button>
        ))}
        <Link to="/account" className="min-h-28 rounded-xl border border-line bg-surface p-4 transition hover:border-accent">
          <strong>Account</strong><p className="mt-1 text-sm text-muted">Manage your investor account.</p>
        </Link>
      </section>
      {showOpportunities ? (
        <section className="mt-6 space-y-3" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-xl font-semibold">Investment Opportunities</h2>
            <button type="button" onClick={() => setShowOpportunities(false)} className="text-sm font-semibold text-accent hover:underline">Back to home</button>
          </div>
          <PrivateListings channel="investor" actor={actor} />
        </section>
      ) : null}
      {showPortfolio ? (
        <section className="mt-6 space-y-3" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-xl font-semibold">Portfolio</h2>
            <button type="button" onClick={() => setShowPortfolio(false)} className="text-sm font-semibold text-accent hover:underline">Back to home</button>
          </div>
          <InvestorBody userId={userId} />
        </section>
      ) : null}
    </div>
  );
}

function InvestorBody({ userId }: { userId: string }) {
  const investmentsQ = useQuery({
    queryKey: ["bridge-investor-investments", userId],
    queryFn: () => listInvestorInvestments(),
  });
  const rows = investmentsQ.data?.investments ?? [];
  const totalCapital = rows.reduce((sum, row) => sum + Number(row.investedAmountPaise ?? 0), 0);

  return (
    <div className="space-y-6">
      {investmentsQ.isPending ? <p className="text-sm text-muted">Loading your assigned investment records…</p> : null}
      {investmentsQ.isError ? (
        <p role="alert" className="rounded-sm border border-line p-4 text-sm text-muted">
          Your portfolio could not be loaded. Totals are hidden until the authenticated data source responds.
        </p>
      ) : null}
      {!investmentsQ.isPending && !investmentsQ.isError ? <>
      <section className="grid gap-3 sm:grid-cols-3">
        <article className="rounded-sm border border-line p-4"><p className="text-xs uppercase tracking-widest text-muted">Scope</p><p className="mt-2 text-sm">Assigned titles only. Read participation. No title edits.</p></article>
        <article className="rounded-sm border border-line p-4"><p className="text-xs uppercase tracking-widest text-muted">Opportunity</p><p className="mt-2 text-sm">Capital is recorded by Bridge. You see only titles assigned to this account.</p></article>
        <article className="rounded-sm border border-line p-4"><p className="text-xs uppercase tracking-widest text-muted">Recorded capital</p><p className="mt-2 text-2xl font-semibold">₹{Math.round(totalCapital / 100).toLocaleString("en-IN")}</p></article>
      </section>

      <section className="rounded-3xl border border-line bg-surface p-6">
        <div className="flex items-end justify-between gap-3">
          <div><p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Portfolio</p><h3 className="mt-1 font-display text-2xl font-semibold">Your investments</h3></div>
        </div>
        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[700px] text-left text-sm">
            <thead className="border-b border-line text-xs uppercase tracking-wider text-muted"><tr><th className="px-3 py-3">Title</th><th className="px-3 py-3">Reference</th><th className="px-3 py-3">Capital</th><th className="px-3 py-3">Participation</th><th className="px-3 py-3">Recorded</th></tr></thead>
            <tbody className="divide-y divide-line">
              {rows.map((row) => <tr key={row.id}><td className="px-3 py-3"><Link to="/title/$id" params={{ id: row.titleId }} className="font-medium hover:text-accent">{row.titleName}</Link></td><td className="px-3 py-3">{row.investmentReference ?? "—"}</td><td className="px-3 py-3">₹{Math.round(Number(row.investedAmountPaise ?? 0) / 100).toLocaleString("en-IN")}</td><td className="px-3 py-3">{Number(row.participationPercent ?? 0).toFixed(2)}%</td><td className="px-3 py-3">{new Date(row.createdAt).toLocaleDateString("en-IN")}</td></tr>)}
              {!rows.length ? <tr><td colSpan={5} className="px-3 py-8 text-center text-muted">No investment records are assigned to this account yet.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </section>
      </> : null}
    </div>
  );
}

