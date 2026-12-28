import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getRoleNotifications } from "@/lib/bridge/notifications";
import { isActionNeeded, safeTargetPath, sortNotifications } from "@/lib/bridge/notification-feed";
import { getStoryConceptAccess } from "@/lib/bridge/story-concept-api";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { NotificationsPanel } from "@/components/bridge/notifications-panel";
import { FilmStatusCards } from "@/components/bridge/film-status-card";
import { OwnerLoopRevenue } from "@/components/bridge/owner-loop-revenue";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { MyChannelStatus } from "@/components/bridge/my-channel-status";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/creator")({ component: Creator });

type CreatorSection = "titles" | "submissions" | null;

function Creator() {
  return (
    <RequireBridge allow="creator">
      {(actor) => (
        <BridgeShell actor={actor} title="Creator dashboard">
          <CreatorHome actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function CreatorHome({ actor }: { actor: BridgeActor }) {
  const [section, setSection] = useState<CreatorSection>(null);
  const ownerNotificationsQ = useQuery({
    queryKey: ["bridge-role-notifications", actor.userId],
    queryFn: () => getRoleNotifications(),
    enabled: !actor.internalRole,
  });
  const nextOwnerAction = sortNotifications(ownerNotificationsQ.data?.notifications ?? [])
    .find((item) => isActionNeeded(item));

  return (
    <div className="bridge-dashboard mx-auto max-w-6xl space-y-5">
      {section ? null : (
        <>
          <section aria-label="Action required" className="rounded-2xl border border-accent/40 bg-surface p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-accent">
                  {nextOwnerAction ? "Action required" : "Next step"}
                </p>
                <h2 className="mt-1 font-display text-lg font-semibold">
                  {nextOwnerAction?.title ?? (ownerNotificationsQ.isPending ? "Checking your films…" : ownerNotificationsQ.isError ? "Could not check your next step" : "No action required")}
                </h2>
                <p className="mt-1 text-sm text-muted">
                  {nextOwnerAction?.message ?? (ownerNotificationsQ.isPending ? " " : ownerNotificationsQ.isError ? "Try again to refresh your status." : "We’ll notify you when something needs your attention.")}
                </p>
              </div>
              {nextOwnerAction ? (
                <a href={safeTargetPath(nextOwnerAction.target_path)} className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-full bg-fg px-5 py-2 text-sm font-semibold text-bg">
                  View request →
                </a>
              ) : (
                <button type="button" onClick={() => ownerNotificationsQ.isError ? void ownerNotificationsQ.refetch() : setSection("titles")} className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-full border border-line px-4 py-2 text-sm font-semibold">
                  {ownerNotificationsQ.isError ? "Retry" : "My titles"}
                </button>
              )}
            </div>
          </section>

          <NotificationsPanel actor={actor} hideActionItems />

          <section aria-labelledby="creator-actions-heading" className="space-y-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">Creator workspace</p>
              <h2 id="creator-actions-heading" className="mt-1 font-display text-2xl font-semibold">What would you like to do?</h2>
              <p className="mt-1 text-sm text-muted">Choose an action. Film submissions, paid services and film management are kept separate.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <ActionCard
                title="Submit a film"
                description="Submit a completed film for independent review."
                detail="No submission fee"
                to="/submit-film"
                primary
              />
              <ActionCard
                title="Submit a story"
                description="Submit a story or concept for consideration."
                detail="₹999 per submission"
                to="/submit-concept"
              />
              <ActionCard
                title="Media services"
                description="Equipment, DIT, storage, post-production, QC and delivery."
                detail="Quotation before payment"
                to="/services"
              />
              <ActionCard
                title="My deliveries"
                description="Track authorised delivery activity and available records."
                detail="Delivery status"
                to="/deliveries"
              />
            </div>
          </section>

          <FilmStatusCards actor={actor} />
          <OwnerLoopRevenue userId={actor.userId} />

          <section aria-labelledby="creator-manage-heading" className="space-y-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">Manage</p>
              <h2 id="creator-manage-heading" className="font-display text-xl font-semibold">Your films and account</h2>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <ManageCard title="My Titles" description="Open your authorised title workspace." onClick={() => setSection("titles")} />
              <ManageCard title="My Submissions" description="Review films and story concepts submitted by your account." onClick={() => setSection("submissions")} />
              <ManageLink title="Account & organisation" description="Profile, organisation, GST, invoices and payout details." to="/account" />
              <ManageLink title="Services" description="Browse the six service categories and request a quotation." to="/services" />
            </div>
          </section>
        </>
      )}

      {section ? (
        <section className="space-y-4" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-xl font-semibold">{section === "titles" ? "My Titles" : "My Submissions"}</h2>
            <button type="button" onClick={() => setSection(null)} className="text-sm font-semibold text-muted underline-offset-4 hover:text-fg hover:underline">
              Back to overview
            </button>
          </div>
          <TitleList empty="No title records are currently available for this account." actor={actor} />
          {section === "submissions" ? <><MyChannelStatus actor={actor} /><MyStoryConcepts actor={actor} /></> : null}
        </section>
      ) : null}
    </div>
  );
}

function ActionCard({ title, description, detail, to, primary = false }: {
  title: string;
  description: string;
  detail: string;
  to: "/submit-film" | "/submit-concept" | "/services" | "/deliveries";
  primary?: boolean;
}) {
  return (
    <Link
      to={to}
      className={`flex min-h-40 flex-col items-start justify-between rounded-2xl border p-4 transition-colors hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${primary ? "border-fg bg-fg text-bg" : "border-line bg-surface text-fg"}`}
    >
      <span>
        <span className="block text-lg font-semibold">{title}</span>
        <span className={`mt-1 block text-sm leading-6 ${primary ? "text-bg/75" : "text-muted"}`}>{description}</span>
      </span>
      <span className="mt-4 flex w-full items-center justify-between gap-3">
        <span className={`text-xs font-semibold ${primary ? "text-bg/80" : "text-muted"}`}>{detail}</span>
        <span aria-hidden="true" className="text-lg">→</span>
      </span>
    </Link>
  );
}

function ManageCard({ title, description, onClick }: { title: string; description: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex min-h-20 items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4 text-left hover:border-accent">
      <span><span className="block font-semibold">{title}</span><span className="mt-1 block text-sm text-muted">{description}</span></span>
      <span aria-hidden="true">→</span>
    </button>
  );
}

function ManageLink({ title, description, to }: { title: string; description: string; to: "/account" | "/services" }) {
  return (
    <Link to={to} className="flex min-h-20 items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4 hover:border-accent">
      <span><span className="block font-semibold">{title}</span><span className="mt-1 block text-sm text-muted">{description}</span></span>
      <span aria-hidden="true">→</span>
    </Link>
  );
}
