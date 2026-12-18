import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { BridgeDashboardCard } from "@/components/bridge/dashboard-card";
import { BusinessInsightsPanel } from "@/components/bridge/business-insights-panel";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";

export const Route = createFileRoute("/creator")({ component: Creator });

type CreatorSection = "titles" | "submissions" | null;

function Creator() {
  return (
    <RequireBridge allow="creator">
      {(actor) => (
        <BridgeShell actor={actor} title="Creator Workspace">
          <CreatorHome />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function CreatorHome() {
  const [section, setSection] = useState<CreatorSection>(null);
  const cards = [
    { title: "My Titles", description: "Open your account-scoped film library and review each title's current workflow status.", onClick: () => setSection("titles") },
    { title: "Submit a Finished Film", description: "Register a completed film and provide its identity and proposed rights scope.", to: "/submit-film" },
    { title: "My Submissions", description: "Review the films and concepts submitted through this creator account.", onClick: () => setSection("submissions") },
    { title: "Deliveries", description: "Track authorized delivery activity and available handover records.", to: "/deliveries" },
    { title: "Business Profile", description: "Maintain your creator identity, organization details and account information.", to: "/account" },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-7">
      <section className="overflow-hidden rounded-2xl border border-line bg-surface">
        <div className="grid gap-6 p-5 sm:p-7 lg:grid-cols-[1fr_auto] lg:items-end">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Creator business workspace</p>
            <h2 className="mt-2 font-display text-2xl font-semibold tracking-tight sm:text-3xl">Manage your films from submission to delivery.</h2>
            <p className="mt-3 text-sm leading-6 text-muted">A dedicated workspace for independent creators and authorized film representatives to submit titles, follow review progress and manage approved delivery activity.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to="/submit-film" className="inline-flex min-h-11 items-center justify-center rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white transition hover:opacity-90">Submit a finished film</Link>
            <Link to="/account" className="inline-flex min-h-11 items-center justify-center rounded-lg border border-line px-4 py-2 text-sm font-semibold transition hover:border-accent">Business profile</Link>
          </div>
        </div>
      </section>

      <BusinessInsightsPanel heading="Film revenue & business insights" description="Track verified licensing receipts and paid settlements from your submitted films." />

      <section aria-labelledby="creator-film-management">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="creator-film-management" className="font-display text-lg font-semibold">Film management</h2>
            <p className="mt-1 text-sm text-muted">Your titles, new film intake and submission history.</p>
          </div>
          <span className="text-xs text-muted">Creator access</span>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {cards.slice(0, 3).map((card) => <BridgeDashboardCard key={card.title} {...card} />)}
        </div>
      </section>

      <section aria-labelledby="creator-business-operations">
        <div className="mb-3">
          <h2 id="creator-business-operations" className="font-display text-lg font-semibold">Business operations</h2>
          <p className="mt-1 text-sm text-muted">Authorized deliveries, verified film revenue and account administration.</p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {cards.slice(3).map((card) => <BridgeDashboardCard key={card.title} {...card} />)}
          <article className="min-h-28 rounded-xl border border-dashed border-line bg-surface p-4">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted">Studio-only service</span>
            <h3 className="mt-2 font-semibold">Story / Concept</h3>
            <p className="mt-1 text-sm text-muted">Concept submissions are available through an authorized Studio account.</p>
          </article>
        </div>
      </section>

      {section ? (
        <section className="space-y-4 rounded-2xl border border-line bg-surface p-4 sm:p-6" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-accent">Creator records</p>
              <h2 className="mt-1 font-display text-xl font-semibold">{section === "titles" ? "My Titles" : "My Submissions"}</h2>
            </div>
            <button type="button" onClick={() => setSection(null)} className="rounded-lg border border-line px-3 py-2 text-sm font-semibold transition hover:border-accent">Back to workspace</button>
          </div>
          <TitleList empty="No title records are currently available for this creator account." />
          {section === "submissions" ? <MyStoryConcepts /> : null}
        </section>
      ) : null}

      <p className="text-xs leading-5 text-muted">Submitting a title creates a Bridge review record. It does not itself approve rights, make a title Licensing Ready or publish a film to Crayons Loop.</p>
    </div>
  );
}
