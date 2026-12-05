import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { StatusChip } from "@/components/bridge/status-rail";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { NewSubmissionPanel } from "@/components/bridge/new-submission-panel";
import { listTitles } from "@/lib/bridge/titles";

export const Route = createFileRoute("/creator")({ component: Creator });

type CreatorSection = "home" | "films" | "add";
const IN_PROGRESS = new Set(["UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW"]);
const LIVE = new Set(["LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"]);

function Creator() {
  return (
    <RequireBridge allow="creator">
      {(actor) => (
        <BridgeShell actor={actor} title="Creator Home">
          <CreatorDashboard actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function CreatorDashboard({ actor }: { actor: { userId: string; organizationId?: string | null } }) {
  const [section, setSection] = useState<CreatorSection>("home");
  const titlesQ = useQuery({
    queryKey: ["bridge-titles", actor.userId, actor.organizationId],
    queryFn: () => listTitles(),
    retry: 1,
  });
  const titles = titlesQ.data?.titles ?? [];
  const inProgress = titles.filter((title) => IN_PROGRESS.has(title.status)).length;
  const live = titles.filter((title) => LIVE.has(title.status)).length;
  const latest = [...titles].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-1 pb-10">
      <nav aria-label="Creator workspace" className="flex gap-1 overflow-x-auto border-b border-line pb-2">
        {([
          ["home", "Home"],
          ["films", "My Films"],
          ["add", "Add Film"],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSection(key)}
            aria-current={section === key ? "page" : undefined}
            className={`shrink-0 rounded-lg px-4 py-2 text-sm font-medium transition ${section === key ? "bg-accent text-bg" : "text-muted hover:bg-surface hover:text-fg"}`}
          >
            {label}
          </button>
        ))}
      </nav>

      {section === "home" ? (
        <section className="space-y-5">
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-2xl font-semibold tracking-tight">Your films</h2>
              <p className="mt-1 text-sm text-muted">One place to manage submissions, review and delivery.</p>
            </div>
            <button type="button" onClick={() => setSection("add")} className="rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-bg">
              + Add film
            </button>
          </header>

          {titlesQ.isPending ? <p className="text-sm text-muted">Loading your films…</p> : null}
          {titlesQ.isError ? (
            <div role="alert" className="rounded-xl border border-line bg-surface p-4 text-sm">
              <p>Your films could not be loaded. No totals are shown until the account-scoped query succeeds.</p>
              <button type="button" onClick={() => void titlesQ.refetch()} className="mt-2 font-semibold text-accent underline">Retry</button>
            </div>
          ) : null}

          {titlesQ.isSuccess ? (
            <>
              <div className="grid grid-cols-3 gap-3">
                <Metric label="My films" value={titles.length} />
                <Metric label="In progress" value={inProgress} />
                <Metric label="Live / licensed" value={live} />
              </div>

              {latest ? (
                <section className="rounded-xl border border-line bg-surface p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Latest update</p>
                      <h3 className="mt-1 truncate text-base font-semibold">{latest.name}</h3>
                      <div className="mt-2"><StatusChip status={latest.status} /></div>
                    </div>
                    <Link to="/title/$id" params={{ id: latest.id }} className="rounded-lg border border-line px-3 py-2 text-sm font-semibold hover:border-accent">
                      Open film →
                    </Link>
                  </div>
                </section>
              ) : (
                <section className="rounded-xl border border-line bg-surface p-5">
                  <h3 className="font-semibold">Start with your first film</h3>
                  <p className="mt-1 text-sm text-muted">Create a title record, then add the required details and assets in its workspace.</p>
                  <button type="button" onClick={() => setSection("add")} className="mt-3 rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-bg">Add a film →</button>
                </section>
              )}
            </>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <QuickLink title="My Films" detail="Open your title records and current status." onClick={() => setSection("films")} />
            <QuickLink title="Add Film" detail="Create a finished-film submission." onClick={() => setSection("add")} />
          </div>
          <p className="text-xs text-muted">Creator access is limited to your authorized records. QC, Legal, licensing and publication decisions remain separate.</p>
        </section>
      ) : null}

      {section === "films" ? (
        <section className="space-y-4">
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-2xl font-semibold">My Films</h2>
              <p className="mt-1 text-sm text-muted">Open a film to manage its metadata, assets, ownership evidence and review status.</p>
            </div>
            <button type="button" onClick={() => setSection("add")} className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-bg">+ Add film</button>
          </header>
          <div className="rounded-xl border border-line bg-surface p-4 sm:p-5">
            <TitleList empty="No films are linked to this Creator account yet." />
          </div>
          <MyStoryConcepts />
        </section>
      ) : null}

      {section === "add" ? (
        <section className="space-y-4">
          <header>
            <h2 className="font-display text-2xl font-semibold">Add Film</h2>
            <p className="mt-1 text-sm text-muted">Create a title record. Submission does not approve QC, ownership, licensing or publication.</p>
          </header>
          <NewSubmissionPanel />
        </section>
      ) : null}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <article className="rounded-xl border border-line bg-surface p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 font-display text-2xl font-semibold tabular-nums">{value}</p>
    </article>
  );
}

function QuickLink({ title, detail, onClick }: { title: string; detail: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="rounded-xl border border-line bg-surface p-4 text-left transition hover:border-accent">
      <span className="block text-sm font-semibold">{title}</span>
      <span className="mt-1 block text-xs text-muted">{detail}</span>
    </button>
  );
}
