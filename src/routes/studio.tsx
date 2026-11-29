import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listTitles } from "@/lib/bridge/titles";

export const Route = createFileRoute("/studio")({ component: Studio });

function Studio() {
  return <RequireBridge allow="studio">{(actor) => <BridgeShell actor={actor} title="Studio Overview"><StudioOverview actor={actor} /></BridgeShell>}</RequireBridge>;
}

function StudioOverview({ actor }: { actor: { userId: string; organizationId?: string | null; organizationName?: string | null; displayName: string } }) {
  const titlesQ = useQuery({
    queryKey: ["bridge-titles", actor.userId, actor.organizationId],
    queryFn: () => listTitles(),
    staleTime: 30_000,
    retry: 1,
  });
  const titles = (titlesQ.data?.titles ?? []).filter((title) => !title.archivedAt);
  const counts = {
    total: titles.length,
    draft: titles.filter((title) => title.status === "DRAFT").length,
    qc: titles.filter((title) => title.status === "QC_REVIEW").length,
    rights: titles.filter((title) => title.status === "RIGHTS_REVIEW").length,
    licensed: titles.filter((title) => ["LICENSING_READY", "LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"].includes(title.status)).length,
  };
  const cards = [
    { to: "/studio/films", title: "Finished Films", detail: "Production titles, search and workflow status", icon: "01" },
    { to: "/studio/stories", title: "Stories", detail: "Story and concept submissions", icon: "02" },
    { to: "/studio/qc-rights", title: "QC & Rights", detail: "Review status, legal and licensing progress", icon: "03" },
    { to: "/studio/dit", title: "DIT & Storage", detail: "Camera-card ingest and OCI verification", icon: "04" },
    { to: "/deliveries", title: "Deliveries", detail: "Buyer delivery requests and fulfilment", icon: "05" },
    { to: "/account", title: "Studio Account", detail: "Profile, organization and account access", icon: "06" },
  ] as const;

  return <div className="mx-auto max-w-6xl space-y-6 pb-12">
    <section className="rounded-3xl border border-line bg-surface p-5 sm:p-7">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Studio workspace</p>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div><h2 className="font-display text-3xl font-semibold">{actor.organizationName || actor.displayName || "Studio"}</h2><p className="mt-2 max-w-2xl text-sm text-muted">Manage your films, stories, rights workflow, secure media and deliveries from one workspace.</p></div>
        <a href="https://crayonsloop.in/" target="_blank" rel="noreferrer" className="rounded-full border border-line px-4 py-2 text-sm font-semibold">Open Crayons Loop ↗</a>
      </div>
      <div className="mt-6 grid gap-3 grid-cols-2 lg:grid-cols-5">
        {[
          ["My films", counts.total],
          ["Draft", counts.draft],
          ["QC review", counts.qc],
          ["Rights review", counts.rights],
          ["Licensed stages", counts.licensed],
        ].map(([label, value]) => <div key={label} className="rounded-2xl bg-elevated p-4"><p className="text-xs text-muted">{label}</p><p className="mt-1 text-2xl font-semibold">{titlesQ.isPending || titlesQ.isError ? "—" : value}</p></div>)}
      </div>
      {titlesQ.isError ? <p role="alert" className="mt-4 text-sm">Studio title summary is unavailable. <button className="font-semibold text-accent underline" onClick={() => void titlesQ.refetch()}>Retry</button></p> : null}
      <div className="mt-6 flex flex-wrap gap-3">
        <Link to="/submit-film" className="rounded-full bg-fg px-5 py-3 text-sm font-semibold text-bg">+ New Finished Film</Link>
        <Link to="/submit-concept" className="rounded-full border border-line px-5 py-3 text-sm font-semibold">New Story / Concept</Link>
      </div>
    </section>
    <section>
      <div className="mb-3"><h3 className="font-display text-xl font-semibold">Studio modules</h3><p className="mt-1 text-sm text-muted">Choose a workspace. Each module uses its existing Bridge service and server-side access controls.</p></div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => <Link key={card.to} to={card.to} className="group rounded-2xl border border-line bg-surface p-5 transition hover:border-accent/50 hover:bg-elevated">
          <div className="flex items-center justify-between"><span className="text-xs font-semibold tracking-widest text-accent">{card.icon}</span><span aria-hidden="true" className="text-muted transition group-hover:translate-x-1">→</span></div>
          <h4 className="mt-4 font-semibold">{card.title}</h4><p className="mt-1 text-sm text-muted">{card.detail}</p>
        </Link>)}
      </div>
    </section>
    <section className="rounded-2xl border border-line bg-surface p-5">
      <h3 className="font-semibold">Bridge release controls</h3>
      <p className="mt-1 text-sm text-muted">QC, Rights, Legal, licensing and publication decisions remain controlled by Bridge. A title is eligible for Crayons Loop only after its current Bridge authorization and publication grant pass server-side checks.</p>
      <Link to="/studio/qc-rights" className="mt-3 inline-block text-sm font-semibold text-accent hover:underline">Review title readiness →</Link>
    </section>
  </div>;
}
