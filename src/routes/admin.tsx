import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listTitles } from "@/lib/bridge/titles";
import { listLoopPublicationReadiness } from "@/lib/bridge/loop-publication";

export const Route = createFileRoute("/admin")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: AdminControlPlane,
});

const PRODUCTION_TITLE_IDS = new Set([
  "cb8c141dc72d727a53a4f35d8851e100",
  "f15e0a5385aaf8365f6ad730de747da0",
  "858f0ec5a11bc9acd2e9c20266541a3a",
]);

function AdminControlPlane() {
  return <RequireBridge allow="super_admin">{(actor) => <AdminBody actor={actor} />}</RequireBridge>;
}

function AdminBody({ actor }: { actor: any }) {
  const titlesQ = useQuery({ queryKey: ["bridge-titles"], queryFn: () => listTitles(), retry: 1 });
  const publicationsQ = useQuery({ queryKey: ["loop-publication-readiness"], queryFn: () => listLoopPublicationReadiness(), retry: 1 });
  const titles = (titlesQ.data?.titles ?? []).filter((title) => PRODUCTION_TITLE_IDS.has(title.id));
  const publications = (publicationsQ.data?.titles ?? []).filter((item) => PRODUCTION_TITLE_IDS.has(item.id));
  const qcCount = titles.filter((title) => ["PREPARING", "QC_REVIEW"].includes(title.status)).length;
  const rightsCount = titles.filter((title) => title.status === "RIGHTS_REVIEW").length;
  const liveCount = publications.filter((item) => item.publication?.published).length;

  return (
    <BridgeShell actor={actor} title="Super Admin">
      <div className="space-y-6">
        <header>
          <p className="text-xs font-semibold uppercase tracking-wider text-accent">Crayons Bridge</p>
          <h2 className="mt-1 font-display text-2xl font-semibold">Super Admin</h2>
        </header>

        <section aria-label="Production status" className="grid gap-3 sm:grid-cols-3">
          <Metric label="Production titles" value={metricValue(titlesQ.isPending, titlesQ.isError, titles.length)} />
          <Metric label="QC queue" value={metricValue(titlesQ.isPending, titlesQ.isError, qcCount)} />
          <Metric label="Rights review" value={metricValue(titlesQ.isPending, titlesQ.isError, rightsCount)} />
        </section>
        {titlesQ.isError ? <p role="alert" className="text-sm text-accent">Production title data unavailable. No empty catalog is assumed.</p> : null}
        {publicationsQ.isError ? <p role="alert" className="text-sm text-accent">Loop publication status unavailable. No publication state is assumed.</p> : null}

        <section className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Commands</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            <Command href="/admin/workstations" title="Submissions & Reviews" detail="Finished Film · Story / Concept · QC · Rights" />
            <Command href="/workspace" title="Production Titles" detail="Three production records" />
            <Command href="/cms?tab=ingest" title="Direct Ingest / Create Title" detail="Create canonical title · Upload masters" />
            <Command href="/cms?tab=licensing" title="Licensing Desk" detail="Rights · Agreements · Commercial terms" />
            <Command href="/cms?tab=publishing" title="Publishing Desk" detail="Bridge authorization → Loop delivery" />
            <Command href="/internal" title="Users & Access" detail="Internal users · Roles · Permissions" />
            <Command href="/admin-cms" title="Website CMS" detail="Public website content" />
          </div>
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Production Catalog</h3>
            <span className="text-xs text-muted">
              {publicationsQ.isPending ? "Loop status loading…" : publicationsQ.isError ? "Loop status unavailable" : liveCount + " published"}
            </span>
          </div>
          {titlesQ.isPending ? <p className="text-sm text-muted">Loading production titles…</p> : null}
          {!titlesQ.isPending && !titlesQ.isError && !titles.length ? <p className="text-sm text-muted">No production title records returned. Database contents are not inferred.</p> : null}
          {titles.map((title) => (
            <Link key={title.id} to="/title/$id" params={{ id: title.id }} className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-4 hover:border-line-strong sm:flex-row sm:items-center sm:justify-between">
              <span className="font-medium">{title.name}</span>
              <span className="text-xs text-muted">{title.status.replaceAll("_", " ")}</span>
            </Link>
          ))}
        </section>
      </div>
    </BridgeShell>
  );
}

function metricValue(pending: boolean, failed: boolean, value: number) {
  return pending ? "…" : failed ? "Error" : String(value);
}

function Command({ href, title, detail }: { href: string; title: string; detail: string }) {
  return (
    <a href={href} className="flex min-h-20 flex-col justify-center rounded-xl border border-line bg-surface px-4 py-3 hover:border-line-strong">
      <span className="font-semibold">{title}</span>
      <span className="mt-1 text-xs text-muted">{detail}</span>
    </a>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}
