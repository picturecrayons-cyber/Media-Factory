import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { StudioMemberDesk } from "@/components/bridge/studio-member-desk";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";
import { useBridgeRealtimeRefresh } from "@/lib/bridge/use-bridge-realtime-refresh";
import { listTitles } from "@/lib/bridge/titles";

export const Route = createFileRoute("/studio")({ component: Studio });

function StudioRealtime({ userId }: { userId: string }) {
  useBridgeRealtimeRefresh({ channelName: `studio-titles:${userId}`, queryKey: ["bridge-titles"] });
  return null;
}

function Studio() {
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio workspace">
          <StudioRealtime userId={actor.userId} />
          <StudioDashboard actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function StudioDashboard({ actor }: { actor: { userId: string; organizationId?: string | null; organizationName?: string | null; displayName: string } }) {
  const [search, setSearch] = useState("");
  const titlesQ = useQuery({
    queryKey: ["bridge-titles", actor.userId, actor.organizationId ?? null],
    queryFn: () => listTitles(),
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: 1,
  });
  const titles = titlesQ.data?.titles ?? [];
  const drafts = titles.filter((title) => title.status === "DRAFT").length;
  const inProgress = titles.filter((title) => ["UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW"].includes(title.status)).length;
  const ready = titles.filter((title) => ["LICENSING_READY", "LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"].includes(title.status)).length;
  const filtered = titles.filter((title) => `${title.name} ${title.language} ${title.year ?? ""}`.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="mx-auto max-w-7xl space-y-8 pb-16">
      <section id="studio-home" className="overflow-hidden rounded-2xl border border-line bg-surface">
        <div className="grid gap-6 p-5 sm:p-8 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
          <div className="max-w-3xl">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Studio control room</p>
            <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl">{actor.organizationName || actor.displayName}</h2>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted">A single workspace for studio-owned films, submissions, production handover and DIT verification. All title access is resolved by Bridge permissions.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to="/submit-film" className="inline-flex min-h-11 items-center rounded-full bg-accent px-5 text-sm font-semibold text-bg hover:opacity-90">Submit finished film</Link>
            <Link to="/deliveries" className="inline-flex min-h-11 items-center rounded-full border border-line-strong px-5 text-sm font-semibold hover:border-accent">Open deliveries</Link>
          </div>
        </div>
        <nav aria-label="Studio workspace sections" className="flex gap-2 overflow-x-auto border-t border-line px-5 py-3 sm:px-8">
          <a href="#studio-titles" className="whitespace-nowrap rounded-full border border-line px-3 py-2 text-xs font-medium">Titles</a>
          <a href="#studio-submissions" className="whitespace-nowrap rounded-full border border-line px-3 py-2 text-xs font-medium">Submissions</a>
          <a href="#studio-operations" className="whitespace-nowrap rounded-full border border-line px-3 py-2 text-xs font-medium">Production & DIT</a>
          <a href="#studio-members" className="whitespace-nowrap rounded-full border border-line px-3 py-2 text-xs font-medium">Members</a>
          <Link to="/account" className="whitespace-nowrap rounded-full border border-line px-3 py-2 text-xs font-medium">Account</Link>
        </nav>
      </section>

      <section aria-label="Studio title summary" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Metric label="Studio titles" value={titles.length} />
        <Metric label="Drafts" value={drafts} />
        <Metric label="In production / review" value={inProgress} />
        <Metric label="Ready / licensed status" value={ready} />
      </section>

      <section id="studio-titles" className="scroll-mt-28 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Studio catalogue</p>
            <h2 className="mt-1 font-display text-2xl font-semibold">Finished films</h2>
            <p className="mt-1 text-sm text-muted">Only titles returned for this verified studio account are displayed. Test fixtures are excluded from non-internal workspaces.</p>
          </div>
          <label className="w-full sm:max-w-xs">
            <span className="sr-only">Search studio titles</span>
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search title, language or year" className="h-11 w-full rounded-full border border-line-strong bg-surface px-4 text-sm outline-none focus:border-accent" />
          </label>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4 sm:p-6">
          {titlesQ.isPending ? <p role="status" className="text-sm text-muted">Loading studio titles…</p> : null}
          {titlesQ.isError ? <div role="alert" className="flex flex-wrap items-center justify-between gap-3 text-sm"><p>Studio titles could not be loaded. No title data is shown until Bridge responds.</p><button type="button" onClick={() => void titlesQ.refetch()} className="font-semibold text-accent underline">Retry</button></div> : null}
          {!titlesQ.isPending && !titlesQ.isError ? <TitleList records={filtered} empty="No finished films match this studio account or search." /> : null}
        </div>
      </section>

      <section id="studio-submissions" className="scroll-mt-28 grid gap-4 lg:grid-cols-[1fr_1fr]">
        <article className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">New title</p>
          <h2 className="mt-2 font-display text-xl font-semibold">Submit a finished film</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted">Create a studio-owned film record and submit its materials for Bridge review. Submission does not grant QC, Legal, Rights or publication approval.</p>
          <Link to="/submit-film" className="mt-5 inline-flex min-h-10 items-center rounded-full border border-line-strong px-4 text-sm font-semibold hover:border-accent">Start film submission</Link>
        </article>
        <article className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Development</p>
          <h2 className="mt-2 font-display text-xl font-semibold">Story & concept submissions</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted">Keep story concepts separate from completed-film records and their licensing assets.</p>
          <Link to="/submit-concept" className="mt-5 inline-flex min-h-10 items-center rounded-full border border-line-strong px-4 text-sm font-semibold hover:border-accent">Submit a concept</Link>
          <div className="mt-5 border-t border-line pt-4"><MyStoryConcepts /></div>
        </article>
      </section>

      <section id="studio-operations" className="scroll-mt-28 space-y-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Production operations</p>
          <h2 className="mt-1 font-display text-2xl font-semibold">Production & DIT</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted">The currently connected operational workflow is camera-card registration, OCI ingest, Primary and Recovery verification, and operator sign-off.</p>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4 sm:p-6">
          <h3 className="font-display text-lg font-semibold">Studio DIT Agent</h3>
          <p className="mt-1 text-sm text-muted">Register source-card manifests, verify both storage copies independently and record DIT sign-off. Server actions require an active authorized Studio membership.</p>
          <div className="mt-5"><DitAgentDesk actor={actor} /></div>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <Capability title="Camera-card ingest" detail="Register source media and manifest evidence through the DIT desk." state="Connected" />
          <Capability title="Primary / Recovery checks" detail="Read-back and checksum verification are required before sign-off." state="Connected workflow" />
          <Capability title="Production calendar & milestones" detail="No connected scheduling or milestone service is enabled in this workspace yet." state="Not connected" />
        </div>
      </section>

      <section id="studio-members" className="scroll-mt-28 space-y-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Organization</p>
          <h2 className="mt-1 font-display text-2xl font-semibold">Members & access</h2>
          <p className="mt-1 text-sm text-muted">Verified member information is read-only. Invitations, role changes, suspensions and owner transfers are not enabled here.</p>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4 sm:p-6"><StudioMemberDesk /></div>
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5 text-xs text-muted">
        <p>Crayons Bridge remains the authority for QC, Legal, Rights and Loop publication decisions.</p>
        <Link to="/account" className="font-semibold hover:text-fg">Studio account settings →</Link>
      </footer>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return <article className="rounded-xl border border-line bg-surface p-4 sm:p-5"><p className="text-xs font-medium text-muted">{label}</p><p className="mt-2 font-display text-3xl font-semibold tabular-nums">{value}</p></article>;
}

function Capability({ title, detail, state }: { title: string; detail: string; state: string }) {
  return <article className="rounded-xl border border-line bg-surface p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{title}</h3><span className="rounded-full border border-line px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted">{state}</span></div><p className="mt-2 text-sm leading-relaxed text-muted">{detail}</p></article>;
}
