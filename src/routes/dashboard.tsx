import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { NotificationsPanel } from "@/components/bridge/notifications-panel";
import { NextActionsPanel } from "@/components/bridge/next-actions";
import { FilmFlowList, useProductionFilms } from "@/components/bridge/admin-desks";
import { MoreSection } from "@/components/bridge/ia-clarity";

export const Route = createFileRoute("/dashboard")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: Dashboard,
});

/** One Super Admin overview: preserve the full notification feed and one prioritised publishing queue. */
function Dashboard() {
  const { titles, publications, requests, titlesQ, publicationsQ, requestsQ } = useProductionFilms();
  return (
    <RequireBridge allow="super_admin">
      {(actor) => (
        <BridgeShell actor={actor} title="Super Admin overview">
          <div className="bridge-dashboard mx-auto max-w-6xl space-y-5">
            <NotificationsPanel actor={actor} />
            <NextActionsPanel
              titles={publications.map((item) => ({
                id: item.id,
                name: titles.find((title) => title.id === item.id)?.name ?? item.slug,
                status: titles.find((title) => title.id === item.id)?.status ?? "",
                ready: item.ready,
                published: Boolean(item.publication?.published),
                blockers: item.blockers,
              }))}
              publishRequests={requests}
              parentLoading={titlesQ.isPending || publicationsQ.isPending || requestsQ.isPending}
              parentError={titlesQ.isError || publicationsQ.isError || requestsQ.isError}
            />
            <MoreSection title="Film progress" hint="Open only when you need the per-title workflow detail.">
              <FilmFlowList />
            </MoreSection>
            <p className="text-xs text-muted">Use All desks in the navigation to open a specific operational workspace.</p>
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}
