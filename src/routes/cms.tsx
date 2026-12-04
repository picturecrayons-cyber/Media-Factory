import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { CreateTitleForm } from "@/components/bridge/title-desk";
import { listTitles } from "@/lib/bridge/titles";
import { listLoopPublicationReadiness } from "@/lib/bridge/loop-publication";
import { hasPermission } from "@/lib/bridge/rbac";
import {
  decideBridgeOwnerSubmission,
  listBridgeAdminOwnerSubmissionQueue,
} from "@/lib/bridge/owner-submission-intake";

export const Route = createFileRoute("/cms")({ component: OperationalCms });

const tabs = [
  { id: "ingest", label: "Ingest", number: "01" },
  { id: "submissions", label: "Submissions", number: "02" },
  { id: "licensing", label: "Rights", number: "03" },
  { id: "publishing", label: "Loop", number: "04" },
] as const;
type Tab = (typeof tabs)[number]["id"];

const ACTIVE_FILM_IDS = new Set([
  "f15e0a5385aaf8365f6ad730de747da0",
  "cb8c141dc72d727a53a4f35d8851e100",
  "858f0ec5a11bc9acd2e9c20266541a3a",
]);

function OperationalCms() {
  return <RequireBridge allow="super_admin">{(actor) => <CmsBody actor={actor} />}</RequireBridge>;
}

function CmsBody({ actor }: { actor: any }) {
  const search = Route.useSearch() as { tab?: Tab };
  const tab: Tab = tabs.some((item) => item.id === search.tab) ? (search.tab as Tab) : "ingest";
  const titlesQ = useQuery({ queryKey: ["bridge-titles"], queryFn: () => listTitles() });
  const pubQ = useQuery({
    queryKey: ["loop-publication-readiness"],
    queryFn: () => listLoopPublicationReadiness(),
  });

  if (titlesQ.isPending || pubQ.isPending) {
    return <BridgeShell actor={actor} title="Bridge CMS"><div className="rounded-2xl border border-line bg-surface p-8 text-sm text-muted">Loading control desk…</div></BridgeShell>;
  }
  if (titlesQ.isError || pubQ.isError) {
    return <BridgeShell actor={actor} title="Bridge CMS"><div role="alert" className="rounded-2xl border border-line bg-surface p-6"><p className="font-semibold">CMS could not load.</p><p className="mt-1 text-sm text-muted">No empty catalog is inferred. Retry the failed request.</p><div className="mt-4 flex gap-2"><Button variant="outline" onClick={() => void titlesQ.refetch()}>Retry titles</Button><Button variant="outline" onClick={() => void pubQ.refetch()}>Retry Loop status</Button></div></div></BridgeShell>;
  }

  const titles = (titlesQ.data?.titles ?? []).filter((title) => ACTIVE_FILM_IDS.has(title.id));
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

        <nav aria-label="CMS workflow" className="grid grid-cols-3 gap-2 rounded-2xl border border-line bg-elevated/50 p-1.5">
          {tabs.map((item) => (
            <Link key={item.id} to="/cms" search={{ tab: item.id }} aria-current={tab === item.id ? "page" : undefined}
              className={`flex min-h-14 items-center justify-center gap-2 rounded-xl px-2 text-sm font-semibold transition-all ${tab === item.id ? "bg-fg text-bg shadow-sm" : "text-muted hover:bg-surface hover:text-fg"}`}>
              <span className="hidden text-[10px] opacity-60 sm:inline">{item.number}</span>{item.label}
            </Link>
          ))}
        </nav>

      <div className="mt-6">
        {tab === "ingest" ? <IngestDesk actor={actor} titles={titles} /> : null}
        {tab === "submissions" ? <SubmissionIntakeDesk /> : null}
        {tab === "licensing" ? <LicensingDesk titles={titles} /> : null}
        {tab === "publishing" ? <PublishingDesk publications={publications} /> : null}
      </div>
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
          {titles.map((title) => <Link key={title.id} to="/title/$id" params={{ id: title.id }} className="group flex min-w-0 items-center justify-between gap-3 rounded-xl border border-line bg-elevated/50 p-4 transition-colors hover:border-accent"><div className="min-w-0"><p className="truncate text-sm font-semibold group-hover:text-accent">{title.name}</p><p className="mt-1 text-xs text-muted">{[title.language, title.year].filter(Boolean).join(" · ")}</p></div><span className="shrink-0 rounded-full border border-line px-2.5 py-1 text-[10px] font-semibold">{String(title.status).replaceAll("_", " ")}</span></Link>)}
        </div>
      </section>
      {canCreate ? <details className="rounded-2xl border border-line bg-surface p-5"><summary className="cursor-pointer list-none text-sm font-semibold">＋ Create another title <span className="ml-2 text-xs font-normal text-muted">Outside current three-film scope</span></summary><div className="mt-4"><CreateTitleForm concise /></div></details> : null}
    </div>
  );
}

function SubmissionIntakeDesk() {
  const queryClient = useQueryClient();
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const queue = useQuery({
    queryKey: ["bridge-owner-submission-queue"],
    queryFn: () => listBridgeAdminOwnerSubmissionQueue(),
  });
  const decision = useMutation({
    mutationFn: (input: {
      titleId: string;
      decision: "ACCEPT" | "REQUEST_CORRECTIONS";
      reason?: string;
    }) => decideBridgeOwnerSubmission({ data: input }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["bridge-owner-submission-queue"] });
    },
  });

  if (queue.isPending) return <p>Loading new submissions…</p>;
  if (queue.isError) {
    return (
      <section className="rounded-3xl border border-line bg-surface p-6">
        <h3 className="font-display text-2xl font-semibold">New Submissions</h3>
        <p className="mt-2 text-sm text-muted" role="alert">
          Submission queue unavailable. Access is restricted to Super Admin; retry after verifying the authenticated session.
        </p>
      </section>
    );
  }

  const rows = queue.data?.submissions ?? [];
  return (
    <section className="rounded-3xl border border-line bg-surface p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Owner intake</p>
          <h3 className="mt-1 font-display text-2xl font-semibold">New Submissions</h3>
          <p className="mt-2 text-sm text-muted">
            Intake decisions acknowledge receipt only. They do not approve QC, Rights, Legal, Licensing or Marketplace publication.
          </p>
        </div>
        <span className="rounded-full border border-line px-3 py-1 text-xs font-semibold">{rows.length} pending</span>
      </div>
      <div className="mt-5 space-y-4">
        {rows.map((row) => (
          <article key={row.title_id} className="rounded-2xl border border-line bg-elevated p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h4 className="font-semibold">{row.title_name}</h4>
                <p className="mt-1 text-xs text-muted">
                  Owner: {row.owner_display_name || row.owner_email || row.owner_user_id}
                  {row.owner_organization_name ? ` · ${row.owner_organization_name}` : ""}
                </p>
                <p className="mt-1 text-xs text-muted">
                  Submitted: {row.submitted_at ? new Date(row.submitted_at).toLocaleString() : "Timestamp unavailable"} · Title status: {row.title_status}
                </p>
              </div>
              <span className="rounded-full border border-line px-3 py-1 text-xs font-semibold">{row.submission_status}</span>
            </div>
            <label className="mt-4 grid gap-1 text-sm">
              Correction reason (required only when requesting corrections)
              <textarea
                value={reasons[row.title_id] ?? ""}
                onChange={(event) => setReasons((current) => ({ ...current, [row.title_id]: event.target.value }))}
                className="min-h-20 w-full rounded-lg border border-line bg-surface p-3"
                maxLength={2000}
              />
            </label>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                disabled={decision.isPending}
                onClick={() => decision.mutate({ titleId: row.title_id, decision: "ACCEPT" })}
              >
                Accept Intake
              </Button>
              <Button
                variant="outline"
                disabled={decision.isPending || !(reasons[row.title_id] ?? "").trim()}
                onClick={() => decision.mutate({
                  titleId: row.title_id,
                  decision: "REQUEST_CORRECTIONS",
                  reason: reasons[row.title_id].trim(),
                })}
              >
                Request Corrections
              </Button>
              <Link to="/title/$id" params={{ id: row.title_id }} className="inline-flex items-center rounded-lg border border-line px-4 py-2 text-sm font-semibold">
                Open title
              </Link>
            </div>
          </article>
        ))}
        {!rows.length ? <p className="py-8 text-center text-sm text-muted">No pending owner submissions.</p> : null}
      </div>
    </section>
  );
}

function LicensingDesk({ titles }: { titles: Array<any> }) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-accent">02 · Rights</p>
      <h3 className="mt-1 font-display text-2xl font-semibold">Licensing status</h3>
      <div className="mt-5 space-y-3">
        {titles.map((title) => <article key={title.id} className="flex flex-col gap-3 rounded-xl border border-line bg-elevated/50 p-4 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><h4 className="font-semibold">{title.name}</h4><p className="mt-1 text-xs text-muted">{title.language} · {String(title.status).replaceAll("_", " ")}</p></div><Link to="/title/$id" params={{ id: title.id }} className="text-sm font-semibold text-accent hover:underline">Open rights record →</Link></article>)}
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
        {publications.map((item) => <article key={item.id} className="rounded-xl border border-line bg-elevated/50 p-4"><div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><h4 className="font-semibold">{item.name}</h4><p className="mt-1 text-xs text-muted">{item.language} · {String(item.bridgeStatus).replaceAll("_", " ")}</p></div><span className={`rounded-full border px-3 py-1 text-[10px] font-bold ${item.publication?.published ? "border-emerald-500/30 text-emerald-500" : item.ready ? "border-line text-fg" : "border-amber-500/30 text-amber-500"}`}>{item.publication?.published ? "LIVE" : item.ready ? "READY" : "BLOCKED"}</span></div>{!item.ready && item.blockers?.length ? <ul className="mt-3 space-y-1 border-t border-line pt-3 text-xs text-muted">{item.blockers.map((blocker: string) => <li key={blocker}>• {blocker}</li>)}</ul> : null}<div className="mt-3"><Link to="/title/$id" params={{ id: item.id }} className="text-sm font-semibold text-accent hover:underline">Open Bridge title →</Link></div></article>)}
        {!publications.length ? <p className="py-6 text-center text-sm text-muted">No publication candidates returned for the three active films.</p> : null}
      </div>
    </section>
  );
}
