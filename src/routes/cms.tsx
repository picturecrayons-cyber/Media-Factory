import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { CreateTitleForm } from "@/components/bridge/title-desk";
import { listTitles } from "@/lib/bridge/titles";
import { listCmsLicensingStatus } from "@/lib/bridge/cms-licensing-status";
import { listLoopPublicationReadiness } from "@/lib/bridge/loop-publication";
import { hasPermission } from "@/lib/bridge/rbac";
import { WebsiteCmsEditor } from "@/components/bridge/website-cms-editor";

export const Route = createFileRoute("/cms")({
  component: OperationalCms,
  validateSearch: (search: Record<string, unknown>): { tab?: "ingest" | "licensing" | "publishing" | "website" } => ({
    tab: ["ingest", "licensing", "publishing", "website"].includes(String(search.tab)) ? (search.tab as "ingest" | "licensing" | "publishing" | "website") : undefined,
  }),
});

const tabs = [
  { id: "ingest", label: "Ingest", number: "01" },
  { id: "licensing", label: "Rights", number: "02" },
  { id: "publishing", label: "Loop", number: "03" },
  { id: "website", label: "Website Content", number: "04" },
] as const;
type Tab = (typeof tabs)[number]["id"];

const ACTIVE_FILM_IDS = new Set([
  "f15e0a5385aaf8365f6ad730de747da0",
  "cb8c141dc72d727a53a4f35d8851e100",
  "858f0ec5a11bc9acd2e9c20266541a3a",
]);

function OperationalCms() {
  return <RequireBridge allow="internal">{(actor) => {
    if (actor.internalRole === "super_admin") return <CmsBody actor={actor} />;
    if (actor.internalRole === "admin") return <WebsiteCmsOnly actor={actor} />;
    return <Navigate to="/" />;
  }}</RequireBridge>;
}

function WebsiteCmsOnly({ actor }: { actor: any }) {
  return <BridgeShell actor={actor} title="Bridge CMS"><div className="space-y-5"><header><p className="text-[11px] font-bold uppercase tracking-[0.18em] text-accent">Crayons Bridge · Unified CMS</p><h2 className="mt-2 font-display text-3xl font-semibold">Website Content</h2><p className="mt-2 text-sm text-muted">Manage approved public homepage copy. Film operations remain restricted to Super Admin.</p></header><WebsiteCmsEditor /></div></BridgeShell>;
}

function CmsBody({ actor }: { actor: any }) {
  const search = Route.useSearch() as { tab?: Tab };
  const tab: Tab = tabs.some((item) => item.id === search.tab) ? (search.tab as Tab) : "ingest";
  const titlesQ = useQuery({ queryKey: ["bridge-titles", actor.userId], queryFn: () => listTitles(), enabled: tab !== "website" });
  const pubQ = useQuery({
    queryKey: ["loop-publication-readiness"],
    queryFn: () => listLoopPublicationReadiness(),
    enabled: tab !== "website",
  });
  const licensingQ = useQuery({
    queryKey: ["cms-licensing-status"],
    queryFn: () => listCmsLicensingStatus(),
    enabled: tab !== "website",
  });

  if (tab === "website") {
    return <BridgeShell actor={actor} title="Bridge CMS"><div className="space-y-5"><header><p className="text-[11px] font-bold uppercase tracking-[0.18em] text-accent">Crayons Bridge · Unified CMS</p><h2 className="mt-2 font-display text-3xl font-semibold">Website Content</h2><p className="mt-2 text-sm text-muted">Manage approved public homepage copy. Film Operations remain in their own protected workspace.</p></header><WebsiteCmsEditor /></div></BridgeShell>;
  }

  if (titlesQ.isPending || pubQ.isPending || licensingQ.isPending) {
    return <BridgeShell actor={actor} title="Bridge CMS"><div className="rounded-2xl border border-line bg-surface p-8 text-sm text-muted">Loading control desk…</div></BridgeShell>;
  }
  if (titlesQ.isError || pubQ.isError || licensingQ.isError) {
    return <BridgeShell actor={actor} title="Bridge CMS"><div role="alert" className="rounded-2xl border border-line bg-surface p-6"><p className="font-semibold">CMS could not load.</p><p className="mt-1 text-sm text-muted">No empty catalog is inferred. Retry the failed request.</p><div className="mt-4 flex gap-2"><Button variant="outline" onClick={() => void titlesQ.refetch()}>Retry titles</Button><Button variant="outline" onClick={() => void pubQ.refetch()}>Retry Loop status</Button><Button variant="outline" onClick={() => void licensingQ.refetch()}>Retry licensing status</Button></div></div></BridgeShell>;
  }

  // LICENSING READY is calculated fail-closed from canonical records, never
  // read from the stored workflow status alone.
  const licensingById = new Map((licensingQ.data?.titles ?? []).map((item) => [item.id, item]));
  const titles = (titlesQ.data?.titles ?? [])
    .filter((title) => ACTIVE_FILM_IDS.has(title.id))
    .map((title) => ({ ...title, licensing: licensingById.get(title.id) ?? null }));
  const publications = (pubQ.data?.titles ?? []).filter((title) => ACTIVE_FILM_IDS.has(title.id));
  const readyCount = publications.filter((item) => item.ready).length;
  const liveCount = publications.filter((item) => item.publication?.published).length;

  return (
    <BridgeShell actor={actor} title="Bridge CMS">
      <div className="space-y-6">
        <section className="relative overflow-hidden rounded-3xl border border-line bg-surface p-5 sm:p-7">
          <div className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full bg-accent/10 blur-3xl" />
          <div className="relative flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
            <div className="max-w-2xl">
              <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-accent">Crayons Bridge · Control desk</p>
              <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl">Content operations</h2>
              <p className="mt-2 text-sm text-muted">Manage the three active film masters across ingest, rights and Loop delivery.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link to="/workspace"><Button variant="outline">Title workspaces ↗</Button></Link>
              <a href="https://crayonsloop.in/" target="_blank" rel="noopener noreferrer"><Button>Open Crayons Loop ↗</Button></a>
            </div>
          </div>
          <div className="relative mt-6 grid grid-cols-3 gap-2 sm:gap-3">
            <Metric label="Active films" value={titles.length} detail="Master records" />
            <Metric label="Loop ready" value={readyCount} detail="All release gates" />
            <Metric label="Published" value={liveCount} detail="Loop catalogue" />
          </div>
        </section>

        <nav aria-label="CMS workflow" className="grid grid-cols-2 gap-2 rounded-2xl sm:grid-cols-4 border border-line bg-elevated/50 p-1.5">
          {tabs.map((item) => (
            <Link key={item.id} to="/cms" search={{ tab: item.id }} aria-current={tab === item.id ? "page" : undefined}
              className={`flex min-h-14 items-center justify-center gap-2 rounded-xl px-2 text-sm font-semibold transition-all ${tab === item.id ? "bg-fg text-bg shadow-sm" : "text-muted hover:bg-surface hover:text-fg"}`}>
              <span className="hidden text-[10px] opacity-60 sm:inline">{item.number}</span>{item.label}
            </Link>
          ))}
        </nav>

        <section className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-w-0">
            {tab === "ingest" ? <IngestDesk actor={actor} titles={titles} /> : null}
            {tab === "licensing" ? <LicensingDesk titles={titles} /> : null}
            {tab === "publishing" ? <PublishingDesk publications={publications} /> : null}
            {tab === "website" ? <WebsiteCmsEditor /> : null}
          </div>
          <aside className="h-fit rounded-2xl border border-line bg-surface p-5">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted">Release rule</p>
            <h3 className="mt-2 font-display text-xl font-semibold">Bridge authorizes. Loop delivers.</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted">No title is published until rights, legal, QC, master, packaging and delivery checks are satisfied.</p>
            <div className="mt-4 border-t border-line pt-4">
              <p className="text-xs text-muted">Active scope</p>
              <p className="mt-1 text-sm font-semibold">3 film records · Existing assets retained</p>
            </div>
          </aside>
        </section>
      </div>
    </BridgeShell>
  );
}

function Metric({ label, value, detail }: { label: string; value: number; detail: string }) {
  return <div className="rounded-xl border border-line bg-elevated/70 p-3 sm:p-4"><p className="text-[10px] font-semibold uppercase tracking-wider text-muted sm:text-xs">{label}</p><p className="mt-1 font-display text-2xl font-semibold tabular-nums sm:text-3xl">{value}</p><p className="mt-0.5 text-[10px] text-muted sm:text-xs">{detail}</p></div>;
}

function IngestDesk({ actor, titles }: { actor: any; titles: Array<any> }) {
  const canCreate = hasPermission(actor, "title.create") || hasPermission(actor, "title.ingest_internal");
  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><p className="text-[11px] font-bold uppercase tracking-[0.18em] text-accent">01 · Ingest</p><h3 className="mt-1 font-display text-2xl font-semibold">Film masters</h3><p className="mt-1 text-sm text-muted">Open a film record to manage its source files and materials.</p></div>
          <span className="rounded-full border border-line px-3 py-1 text-xs font-semibold">{titles.length} films in scope</span>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          {titles.map((title) => <Link key={title.id} to="/title/$id" params={{ id: title.id }} className="group flex min-w-0 items-center justify-between gap-3 rounded-xl border border-line bg-elevated/50 p-4 transition-colors hover:border-accent"><div className="min-w-0"><p className="truncate text-sm font-semibold group-hover:text-accent">{title.name}</p><p className="mt-1 text-xs text-muted">{[title.language, title.year].filter(Boolean).join(" · ")}</p></div><span className="shrink-0 rounded-full border border-line px-2.5 py-1 text-[10px] font-semibold">{title.licensing?.label ?? "NOT READY"}</span></Link>)}
        </div>
      </section>
      {canCreate ? <details className="rounded-2xl border border-line bg-surface p-5"><summary className="cursor-pointer list-none text-sm font-semibold">＋ Create another title <span className="ml-2 text-xs font-normal text-muted">Outside current three-film scope</span></summary><div className="mt-4"><CreateTitleForm concise /></div></details> : null}
    </div>
  );
}

function LicensingDesk({ titles }: { titles: Array<any> }) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-accent">02 · Rights</p>
      <h3 className="mt-1 font-display text-2xl font-semibold">Licensing status</h3>
      <p className="mt-1 text-sm text-muted">Calculated from verified rights, legal, QC and asset records. Missing evidence is NOT READY.</p>
      <div className="mt-5 space-y-3">
        {titles.map((title) => <article key={title.id} className="flex flex-col gap-3 rounded-xl border border-line bg-elevated/50 p-4 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><h4 className="font-semibold">{title.name}</h4><p className="mt-1 text-xs text-muted">{title.language} · {title.licensing?.label ?? "NOT READY"}</p>{title.licensing && !title.licensing.ready && title.licensing.blockers.length ? <p className="mt-1 text-xs text-muted">Blocked: {title.licensing.blockers.join(", ")}</p> : null}</div><Link to="/title/$id" params={{ id: title.id }} className="text-sm font-semibold text-accent hover:underline">Open rights record →</Link></article>)}
        {!titles.length ? <p className="text-sm text-muted">No matching film records returned.</p> : null}
      </div>
      <div className="mt-4"><Link to="/internal"><Button variant="outline">Internal review desk</Button></Link></div>
    </section>
  );
}

function PublishingDesk({ publications }: { publications: Array<any> }) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-[11px] font-bold uppercase tracking-[0.18em] text-accent">03 · Loop delivery</p><h3 className="mt-1 font-display text-2xl font-semibold">Publication gate</h3><p className="mt-1 text-sm text-muted">Readiness is evaluated from Bridge records; no gate is bypassed here.</p></div><a href="https://crayonsloop.in/" target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-accent hover:underline">Open Loop ↗</a></div>
      <div className="mt-5 space-y-3">
        {publications.map((item) => <article key={item.id} className="rounded-xl border border-line bg-elevated/50 p-4"><div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><h4 className="font-semibold">{item.name}</h4><p className="mt-1 text-xs text-muted">{item.language} · {String(item.bridgeStatus).replaceAll("_", " ")}</p></div><span className={`rounded-full border px-3 py-1 text-[10px] font-bold ${item.publication?.published ? "border-brand-cyan/50 bg-brand-sky text-brand-blue" : item.ready ? "border-line text-fg" : "border-amber-500/30 text-amber-500"}`}>{item.publication?.published ? "LIVE" : item.ready ? "READY" : "BLOCKED"}</span></div>{!item.ready && item.blockers?.length ? <ul className="mt-3 space-y-1 border-t border-line pt-3 text-xs text-muted">{item.blockers.map((blocker: string) => <li key={blocker}>• {blocker}</li>)}</ul> : null}<div className="mt-3"><Link to="/title/$id" params={{ id: item.id }} className="text-sm font-semibold text-accent hover:underline">Open Bridge title →</Link></div></article>)}
        {!publications.length ? <p className="py-6 text-center text-sm text-muted">No publication candidates returned for the three active films.</p> : null}
      </div>
    </section>
  );
}
