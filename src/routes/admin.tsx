import { createFileRoute, Outlet, useLocation } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { NextActionsPanel } from "@/components/bridge/next-actions";
import { useProductionFilms } from "@/components/bridge/admin-desks";
import { MoreSection } from "@/components/bridge/ia-clarity";

export const Route = createFileRoute("/admin")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: AdminControlPlane,
});

function AdminControlPlane() {
  // /admin is the parent layout for every desk below it: child desks must
  // render through the Outlet, only the exact /admin path shows Do next.
  const pathname = useLocation({ select: (location) => location.pathname });
  if (pathname.replace(/\/$/, "") !== "/admin") return <Outlet />;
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
      <div className="bridge-dashboard space-y-6">
        <a
          href="/admin/invitations#buyer-invite-form"
          className="flex min-h-16 items-center justify-between gap-3 rounded-2xl border border-accent bg-surface px-5 py-4 transition-colors hover:bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <span>
            <span className="block font-semibold">Invite a Creator, Studio, Buyer or Investor</span>
            <span className="mt-1 block text-xs text-muted">Assess existing accounts, verify organization evidence, send invitations and manage separate access approvals.</span>
          </span>
          <span aria-hidden="true" className="shrink-0 text-lg text-accent">→</span>
        </a>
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
        <MoreSection title="Workspaces" hint="Open only the workspace needed for the next action.">
          <div className="space-y-5">
            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Revenue & business</h3>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                <Command href="/admin/enquiries" title="Business Enquiries" detail="Review, assign and track buyer and partner leads" />
                <Command href="/admin/invitations" title="Invitations & Mapping" detail="Invite people and map titles to Buyers / Investors" />
                <Command href="/admin/loop-business" title="Loop Business" detail="Separate Loop users, subscriptions, rentals and audience analytics" />
              </div>
            </section>
            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Rights & publishing</h3>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                <Command href="/admin/workstations?tab=Titles" title="Film submissions" detail="New titles received from creators and studios · QC · Rights" />
                <Command href="/admin/titles" title="Production Titles" detail="Film catalogue and posters" badge={titles.length + " films"} />
                <Command href="/admin/licensing" title="Licensing" detail="Owners, proposals, agreements — who signs next" />
                <Command href="/admin/publishing" title="Publishing" detail="Publish to Loop when every gate passes" badge={publications.filter((i) => i.publication?.published).length + " live on Loop"} />
                <Command href="/admin/channels" title="Channels" detail="Loop public · Buyers / Investors private listings" />
              </div>
            </section>
            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Operations & platform</h3>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                <Command href="/admin/mastering" title="Mastering" detail="Internal tool for preparing streaming copies" />
                <Command href="/admin/users" title="Users & Access" detail="Internal users, roles, organisation verification" />
                <Command href="/admin/services" title="Service Readiness" detail="Verify configured rates and fulfilment availability" />
                <Command href="/cms?tab=ingest" title="Direct Ingest / Create Title" detail="Create canonical title · Upload masters" />
                <Command href="/admin/database" title="Database Updates" detail="Apply registered production updates" />
                <Command href="/admin-cms" title="Website CMS" detail="Public website content" />
              </div>
            </section>
          </div>
        </MoreSection>
      </div>
    </BridgeShell>
  );
}

function Command({ href, title, detail, badge }: { href: string; title: string; detail: string; badge?: string }) {
  return (
    <a href={href} aria-label={title + " — " + detail} className="group flex min-h-20 items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3 transition-colors hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-2 font-semibold">{title}{badge ? <span className="rounded-full border border-line px-2 py-0.5 text-[10px] font-semibold text-muted">{badge}</span> : null}</span>
        <span className="mt-1 block text-xs text-muted">{detail}</span>
      </span>
      <span aria-hidden="true" className="shrink-0 text-lg text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-accent">→</span>
    </a>
  );
}
