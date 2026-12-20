import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { getMigrationDeskStatus, applyRegisteredMigration } from "@/lib/bridge/migration-desk";
import { listTitleOwnerStatus } from "@/lib/bridge/owner-assignment";
import { submitLoopLicense, requestOwnerDocuments } from "@/lib/bridge/title-licensing";
import { listTitles, archiveTestTitles } from "@/lib/bridge/titles";
import { isObviousTestTitle } from "@/lib/bridge/test-title";
import { commandChain, filmProgress, licenceWindow, proposalNeedsSending } from "@/lib/bridge/intelligent-automation";
import type { BridgeTitle } from "@/lib/bridge/types";
import { DoneCollapse } from "@/components/bridge/ia-clarity";

/**
 * Intelligent automation: one primary "Do next" button executes the next
 * safe step. Owners, terms (80:20 WORLDWIDE TVOD, default 3 years) and
 * state are already known to the app — nothing is re-typed, nothing is
 * clicked film-by-film. Bulk actions send proposals / reminders, apply
 * database updates and archive test titles. Owner sign/accept, legal
 * approve and publish remain explicit human decisions.
 */
export function IntelligentAutomationPanel({
  titles,
  publications,
}: {
  titles: BridgeTitle[];
  publications: { id: string; publication: { published: boolean } | null }[];
}) {
  const queryClient = useQueryClient();
  const [termYears, setTermYears] = useState(3);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [reminded, setReminded] = useState(false);

  const migrationsQ = useQuery({ queryKey: ["migration-desk"], queryFn: () => getMigrationDeskStatus(), retry: 1 });
  const ownersQ = useQuery({ queryKey: ["title-owner-status"], queryFn: () => listTitleOwnerStatus(), retry: 1 });
  const allTitlesQ = useQuery({ queryKey: ["bridge-titles-all"], queryFn: () => listTitles(), retry: 1 });

  const pendingMigrations = (migrationsQ.data?.migrations ?? []).filter((m) => !m.applied);
  const ownerOf = (id: string) => ownersQ.data?.titles.find((t) => t.titleId === id);
  const proposalsToSend = titles.filter((t) => proposalNeedsSending(ownerOf(t.id)?.licenceStatus));
  const testTitles = (allTitlesQ.data?.titles ?? []).filter((t) => !t.archivedAt && isObviousTestTitle(t.name));

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["migration-desk"] }),
      queryClient.invalidateQueries({ queryKey: ["title-owner-status"] }),
      queryClient.invalidateQueries({ queryKey: ["bridge-titles"] }),
      queryClient.invalidateQueries({ queryKey: ["bridge-titles-all"] }),
      queryClient.invalidateQueries({ queryKey: ["loop-publication-readiness"] }),
    ]);
  }

  async function run(kind: string, fn: () => Promise<string>) {
    setBusy(kind);
    setMessage(null);
    try {
      setMessage(await fn());
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(null);
      await refresh();
    }
  }

  const applyAllRaw = async () => {
      const done: string[] = [];
      for (const m of pendingMigrations) {
        await applyRegisteredMigration({ data: { migrationId: m.id, confirm: true as const } });
        done.push(m.label);
      }
      return done.length ? `Applied: ${done.join(", ")}` : "All database updates already applied.";
  };

  const sendAllProposalsRaw = async () => {
      const results: string[] = [];
      let failures = 0;
      for (const title of proposalsToSend) {
        try {
          const r = await submitLoopLicense({
            data: {
              titleId: title.id,
              territories: ["WORLDWIDE"] as const,
              languages: [title.language],
              ...licenceWindow(termYears),
              exclusivity: "NON_EXCLUSIVE" as const,
              rightsOwnerSharePct: 80 as const,
              distributorSharePct: 20 as const,
            },
          });
          results.push(`${title.name}: proposal sent to ${ownerOf(title.id)?.ownerEmail ?? "owner"}${r.ownerEmailSent ? " (email + notification)" : " (notification; email not sent)"}`);
        } catch (e) {
          failures += 1;
          results.push(`${title.name}: FAILED — ${e instanceof Error ? e.message : "failed"}`);
        }
      }
      const summary = results.join(" · ") || "Proposals already sent to all owners.";
      if (failures > 0) throw new Error(summary);
      return summary;
  };

  const remindAllRaw = async () => {
      setReminded(true);
      const results: string[] = [];
      for (const title of titles) {
        const r = await requestOwnerDocuments({ data: { titleId: title.id } });
        results.push(r.sent ? `${title.name}: reminded (${r.missing.length} document${r.missing.length === 1 ? "" : "s"} missing)` : `${title.name}: documents complete`);
      }
      return results.join(" · ");
  };

  const archiveAllRaw = async () => {
      if (!testTitles.length) return "No test titles to archive.";
      const r = await archiveTestTitles({ data: { titleIds: testTitles.map((t) => t.id), confirm: true as const } });
      return `Archived ${r.archived.length} test title${r.archived.length === 1 ? "" : "s"}${r.skipped.length ? `, skipped ${r.skipped.length}` : ""}.`;
  };

  const applyAll = () => run("migrations", applyAllRaw);
  const sendAllProposals = () => {
    // Prefilled terms are a proposal, never accepted terms: owner must
    // review/sign, then legal approval and publish stay separate.
    const list = proposalsToSend.map((t) => `• ${t.name} → ${ownerOf(t.id)?.ownerEmail ?? "owner"}`).join("\n");
    if (!window.confirm(`Send licence proposals?\n\n${list}\n\nProposed terms: 80:20 · WORLDWIDE · TVOD · ${termYears} year${termYears === 1 ? "" : "s"}. These are not accepted until each owner reviews and signs; legal approval and publish remain separate decisions.`)) return;
    void run("proposals", sendAllProposalsRaw);
  };
  const remindAll = () => run("remind", remindAllRaw);
  const archiveAll = () => {
    // Reviewed bulk action: exact titles + status shown before archiving.
    const list = testTitles.map((t) => `• ${t.name} (${t.status})`).join("\n");
    if (!window.confirm(`Archive these ${testTitles.length} test title${testTitles.length === 1 ? "" : "s"}?\n\n${list}\n\nArchiving is reversible from Archived titles and is audit-logged. Titles in review/licensing/published states are skipped by the server.`)) return;
    void run("archive", archiveAllRaw);
  };

  const chain = commandChain({
    pendingMigrations: pendingMigrations.length,
    proposalsToSend: proposalsToSend.length,
    ownersToRemind: reminded ? 0 : titles.filter((t) => ownerOf(t.id)?.licenceStatus === "PENDING_OWNER_ACCEPTANCE").length,
    testTitlesToArchive: testTitles.length,
  });

  /** ONE click: process every safe automatic step, then stop at the
   * next human decision (owner sign / legal / publish). */
  const runEverythingSafe = () =>
    run("command-centre", async () => {
      const raw: Record<string, () => Promise<string>> = {
        "apply-migrations": applyAllRaw,
        "send-proposals": sendAllProposalsRaw,
        "remind-owners": remindAllRaw,
        
      };
      const done: string[] = [];
      for (const step of chain) {
        try { done.push(`✓ ${step.label} — ${await raw[step.kind]()}`); }
        catch (e) { done.push(`✗ ${step.label} — ${e instanceof Error ? e.message : "failed"}`); }
      }
      return done.length ? done.join(" · ") + " · Next: only human decisions remain below." : "All caught up — only human decisions remain below.";
    });


  return (
    <section aria-label="Command Centre" className="space-y-4 rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold">⚡ Command Centre — one click, app processes the rest</h3>
          <p className="mt-1 text-xs text-muted">
            One click runs safe steps in order (database updates → proposals → owner reminders). Prefilled terms (80:20 · WORLDWIDE · TVOD) are a proposal only — owner sign, legal approve and publish stay separate human decisions. Bulk archive is a separate reviewed action below.
          </p>
        </div>
        <label className="flex items-center gap-2 text-xs text-muted">
          Licence term
          <select
            aria-label="Licence term in years"
            className="rounded-lg border border-line bg-elevated/50 px-2 py-1.5 text-sm"
            value={termYears}
            onChange={(e) => setTermYears(Number(e.target.value))}
          >
            {[1, 3, 5].map((y) => (
              <option key={y} value={y}>{y} year{y === 1 ? "" : "s"}</option>
            ))}
          </select>
        </label>
      </div>

      <Button type="button" className="min-h-12 w-full text-base sm:w-auto" disabled={busy !== null || chain.length === 0} onClick={() => void runEverythingSafe()}>
        {busy ? "Working — processing every safe step…" : chain.length ? `▶ Run everything safe now (${chain.length} step${chain.length === 1 ? "" : "s"}) →` : "✓ All caught up — only human decisions below"}
      </Button>
      {chain.length ? (
        <ol className="list-decimal space-y-0.5 pl-5 text-xs text-muted">
          {chain.map((step) => <li key={step.kind}>{step.label}</li>)}
        </ol>
      ) : null}

      {/* Completed bulk work disappears: a button with nothing left to
          do is not shown at all, never left greyed on the front. */}
      <div className="flex flex-wrap gap-2">
        {pendingMigrations.length ? (
          <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => void applyAll()}>
            Apply all database updates ({pendingMigrations.length})
          </Button>
        ) : null}
        {proposalsToSend.length ? (
          <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => void sendAllProposals()}>
            Send proposals to all owners ({proposalsToSend.length})
          </Button>
        ) : null}
        {titles.length ? (
          <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => void remindAll()}>
            Remind all owners for documents
          </Button>
        ) : null}
        {testTitles.length ? (
          <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => void archiveAll()}>
            Review & archive test titles ({testTitles.length})
          </Button>
        ) : null}
      </div>

      {message ? <p role="status" className="text-xs text-muted">{message}</p> : null}

      <div className="grid gap-3 sm:grid-cols-3">
        {titles.map((title) => {
          const owner = ownerOf(title.id);
          const published = Boolean(publications.find((p) => p.id === title.id)?.publication?.published);
          const progress = filmProgress({
            ownerAssigned: Boolean(owner?.ownerEmail),
            licenceStatus: owner?.licenceStatus,
            published,
          });
          return (
            <article key={title.id} className="rounded-xl border border-line bg-elevated/40 p-3">
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-semibold">{title.name}</p>
                <span className="text-sm font-bold tabular-nums">{progress.percent}%</span>
              </div>
              <p className="mt-0.5 truncate text-xs text-muted">
                {owner?.ownerName ?? "Owner not assigned"}{owner?.ownerEmail ? ` · ${owner.ownerEmail}` : ""}
              </p>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={progress.percent} aria-valuemin={0} aria-valuemax={100} aria-label={`${title.name} progress`}>
                <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${progress.percent}%` }} />
              </div>
              {/* Only pending steps stay on the front; done steps
                  collapse into one muted line. */}
              <ul className="mt-2 space-y-0.5 text-xs">
                {progress.steps.filter((s) => !s.done).map((s) => (
                  <li key={s.label}><span aria-hidden="true">○</span><span className="sr-only">Pending: </span> {s.label}</li>
                ))}
              </ul>
              <div className="mt-1.5">
                <DoneCollapse count={progress.steps.filter((s) => s.done).length}>
                  <p className="text-xs text-muted">
                    {progress.steps.filter((s) => s.done).map((s) => "✓ " + s.label).join(" · ")}
                  </p>
                </DoneCollapse>
              </div>
              <p className="mt-2 text-xs font-semibold">Next: {progress.nextActor}</p>
            </article>
          );
        })}
      </div>
    </section>
  );
}
