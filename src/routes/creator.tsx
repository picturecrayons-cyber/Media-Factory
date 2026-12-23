import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getRoleNotifications } from "@/lib/bridge/notifications";
import { isActionNeeded, safeTargetPath, sortNotifications } from "@/lib/bridge/notification-feed";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { NotificationsPanel } from "@/components/bridge/notifications-panel";
import { FilmStatusCards } from "@/components/bridge/film-status-card";
import { RevenueCatalogue } from "@/components/bridge/revenue-catalogue";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { MyChannelStatus } from "@/components/bridge/my-channel-status";
import type { BridgeActor } from "@/lib/bridge/session";
import { Link } from "@tanstack/react-router";

export const Route = createFileRoute("/creator")({ component: Creator });

type CreatorSection = "titles" | "submissions" | null;

function Creator() {
  return (
    <RequireBridge allow="creator">
      {(actor) => (
        <BridgeShell actor={actor} title="Workspace">
          <CreatorHome actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function Facility({ to, title, detail }: { to: string; title: string; detail: string }) {
  const classes = "group flex min-h-[76px] flex-col justify-between rounded-xl border border-line bg-surface p-3 transition hover:border-accent hover:bg-accent-soft/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
  const content = (
    <>
      <strong className="text-sm font-semibold">{title}</strong>
      <span className="flex items-center justify-between gap-2 text-xs text-muted"><span>{detail}</span><span aria-hidden="true" className="transition-transform group-hover:translate-x-0.5">→</span></span>
    </>
  );
  return to.startsWith("#")
    ? <a href={to} className={classes}>{content}</a>
    : <Link to={to as never} className={classes}>{content}</Link>;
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
          {nextOwnerAction ? (
            <section aria-label="Action required" className="rounded-xl border border-accent/40 bg-surface px-4 py-3">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-accent">Action required</p>
                  <h2 className="mt-1 text-base font-semibold">{nextOwnerAction.title}</h2>
                  <p className="mt-1 text-sm leading-5 text-muted">{nextOwnerAction.message}</p>
                </div>
                <a href={safeTargetPath(nextOwnerAction.target_path)} className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-lg bg-fg px-4 py-2 text-sm font-semibold text-bg">Open request →</a>
              </div>
            </section>
          ) : (
            <section className="rounded-xl border border-line bg-surface px-4 py-3">
              <p className="text-sm font-medium">{ownerNotificationsQ.isPending ? "Checking your workspace…" : ownerNotificationsQ.isError ? "Action status unavailable." : "No action required right now."}</p>
              {ownerNotificationsQ.isError ? <button type="button" onClick={() => void ownerNotificationsQ.refetch()} className="mt-1 text-xs font-semibold text-accent underline">Retry</button> : null}
            </section>
          )}

          <section aria-label="My films" className="rounded-xl border border-line bg-surface p-4">
            <div className="mb-2 flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold">My films</h2>
              <button type="button" onClick={() => setSection("titles")} className="text-xs font-semibold text-muted hover:text-fg">All titles →</button>
            </div>
            <FilmStatusCards actor={actor} />
          </section>

          <section aria-label="Bridge facilities" className="space-y-3">
            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">Bridge facilities</p>
                <h2 className="mt-0.5 font-display text-lg font-semibold">Your tools</h2>
              </div>
              <span className="text-xs text-muted">One workspace · every stage</span>
            </div>
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              <Facility to="/submit-film" title="Finished film" detail="Submit for review" />
              <Facility to="/submit-concept" title="Story / concept" detail="Submit an idea" />
              <Facility to="#services" title="Media services" detail="QC · mastering · storage" />
              <Facility to="/deliveries" title="Deliveries" detail="Secure delivery activity" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2.5">
              <div><p className="text-sm font-semibold">Account & organisation</p><p className="text-xs text-muted">Profile, GST, invoices and payout details</p></div>
              <Link to="/account" className="text-sm font-semibold text-muted hover:text-fg">Manage →</Link>
            </div>
            <details id="services" className="rounded-xl border border-line bg-surface">
              <summary className="cursor-pointer list-none px-4 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">Explore all media services <span className="float-right text-muted">＋</span></summary>
              <div className="border-t border-line p-3"><RevenueCatalogue audience="creator" /></div>
            </details>
          </section>

          <details id="notifications" className="rounded-xl border border-line bg-surface">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
              <span>Notifications & activity</span>
              <span className="text-xs font-normal text-muted">{ownerNotificationsQ.data?.notifications?.length ?? 0} updates · View</span>
            </summary>
            <div className="border-t border-line p-3"><NotificationsPanel actor={actor} /></div>
          </details>
        </>
      )}

      {section ? (
        <section className="space-y-4" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-xl font-semibold">{section === "titles" ? "My Titles" : "My Submissions"}</h2>
            <button type="button" onClick={() => setSection(null)} className="text-sm font-semibold text-muted hover:text-fg">Back to workspace</button>
          </div>
          <TitleList empty="No title records are currently available for this account." actor={actor} />
          {section === "submissions" ? <><MyChannelStatus actor={actor} /><MyStoryConcepts actor={actor} /></> : null}
        </section>
      ) : null}
    </div>
  );
}
