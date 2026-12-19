import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { NextActionsPanel } from "@/components/bridge/next-actions";
import { FilmFlowList, useProductionFilms } from "@/components/bridge/admin-desks";

export const Route = createFileRoute("/admin")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: AdminControlPlane,
});

function AdminControlPlane() {
  return <RequireBridge allow="super_admin">{(actor) => <AdminBody actor={actor} />}</RequireBridge>;
}

/**
 * Super Admin home = Do next only. Every desk lives on its own page below,
 * so nothing is buried in one long page and sent/waiting/returned is clear.
 */
function AdminBody({ actor }: { actor: any }) {
  const { titles, publications, requests, titlesQ, publicationsQ, requestsQ } = useProductionFilms();
  return (
    <BridgeShell actor={actor} title="Super Admin">
      <div className="space-y-6">
        <NextActionsPanel
          titles={publications.map((item) => ({
            id: item.id,
            name: titles.find((t) => t.id === item.id)?.name ?? item.slug,
            status: titles.find((t) => t.id === item.id)?.status ?? "",
            ready: item.ready,
            published: Boolean(item.publication?.published),
            blockers: item.blockers,
          }))}
          publishRequests={requests}
          parentLoading={titlesQ.isPending || publicationsQ.isPending || requestsQ.isPending}
          parentError={titlesQ.isError || publicationsQ.isError || requestsQ.isError}
        />
        <FilmFlowList />
        <section aria-label="Desks" className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Desks — one page each</h3>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <Command href="/admin/workstations" title="Submissions & Reviews" detail="Finished Film · Story / Concept · QC · Rights" />
            <Command href="/admin/titles" title="Production Titles" detail="Film catalogue and posters" />
            <Command href="/admin/licensing" title="Licensing" detail="Owners, proposals, agreements — who signs next" />
            <Command href="/admin/publishing" title="Publishing" detail="Publish to Loop when every gate passes" />
            <Command href="/admin/channels" title="Channels" detail="Loop public · Buyers / Investors private listings" />
            <Command href="/admin/invitations" title="Invitations & Mapping" detail="Invite people, map titles to Buyers / Investors" />
            <Command href="/admin/users" title="Users & Access" detail="Internal users, roles, organisation verification" />
            <Command href="/admin/enquiries" title="Business Enquiries" detail="Review, assign and track public leads" />
            <Command href="/admin/database" title="Database Updates" detail="Apply registered production updates" />
            <Command href="/admin/services" title="Service Readiness" detail="Verify active rates and fulfilment availability" />
            <Command href="/cms?tab=ingest" title="Direct Ingest / Create Title" detail="Create canonical title · Upload masters" />
            <Command href="/admin-cms" title="Website CMS" detail="Public website content" />
          </div>
        </section>
      </div>
    </BridgeShell>
  );
}

function Command({ href, title, detail }: { href: string; title: string; detail: string }) {
  return (
    <a href={href} className="flex min-h-20 flex-col justify-center rounded-xl border border-line bg-surface px-4 py-3 hover:border-line-strong">
      <span className="font-semibold">{title} →</span>
      <span className="mt-1 text-xs text-muted">{detail}</span>
    </a>
  );
}
