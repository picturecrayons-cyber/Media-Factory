import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { listReviewerWorkspace, reviewAdminTitle } from "@/lib/bridge/admin-workstations";
import { hasPermission } from "@/lib/bridge/rbac";
import type { BridgeActor } from "@/lib/bridge/session";

type QueueTitle = {
  id: string;
  name: string;
  status: string;
  language?: string;
  year?: number | null;
  runtime_minutes?: number | null;
  asset_count?: number;
  qc_status?: string | null;
  qc_case_id?: string | null;
  legal_status?: string | null;
  legal_case_id?: string | null;
  grant_id?: string | null;
  grant_status?: string | null;
  territories?: unknown;
  languages?: unknown;
  media?: unknown;
  window_start?: string | null;
  window_end?: string | null;
  exclusivity?: string | null;
  evidence?: unknown;
};
type Snapshot = { id: string; title_id: string; title_name: string; period_start: string; period_end: string; status: string; snapshot: unknown; created_at: string };
type WorkspaceData = { role: string; titles?: QueueTitle[]; snapshots?: Snapshot[] };

const roleLabels: Record<string, string> = {
  qc_reviewer: "QC Reviewer",
  legal_reviewer: "Legal Reviewer",
  licensing_manager: "Licensing Manager",
  finance: "Finance",
};

function jsonLabel(value: unknown) {
  if (value == null) return "Not recorded";
  return typeof value === "string" ? value : JSON.stringify(value);
}

export function ReviewerWorkspace({ actor }: { actor: BridgeActor }) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["bridge-reviewer-workspace", actor.userId, actor.internalRole],
    queryFn: () => listReviewerWorkspace(),
    retry: 1,
  });
  const review = useMutation({
    mutationFn: reviewAdminTitle,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["bridge-reviewer-workspace", actor.userId, actor.internalRole] });
      await qc.invalidateQueries({ queryKey: ["bridge-titles"] });
    },
  });
  const data = query.data as WorkspaceData | undefined;
  const titles = data?.titles ?? [];

  return (
    <div className="space-y-6">
      <section className="rounded-3xl border border-line bg-surface p-6 sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Bridge Internal Team</p>
        <h2 className="mt-2 font-display text-3xl font-semibold">Reviewer Workspaces</h2>
        <p className="mt-2 max-w-3xl text-sm text-muted">
          Internal approval workspace for {roleLabels[actor.internalRole ?? ""] ?? "authorized staff"}.
          This is not the Buyer Screening Room and not Crayons Loop public viewing.
        </p>
        <p className="mt-3 text-xs text-muted">Signed in as {actor.email} · {roleLabels[actor.internalRole ?? ""] ?? actor.internalRole}</p>
      </section>

      {query.isPending ? <p role="status" className="text-sm text-muted">Loading your role-specific review queue…</p> : null}
      {query.isError ? <p role="alert" className="rounded-xl border border-line p-4 text-sm">Reviewer queue unavailable. No approval or readiness state is assumed.</p> : null}

      {actor.internalRole === "qc_reviewer" ? (
        <section className="space-y-3">
          <header><h3 className="font-display text-2xl font-semibold">Technical QC Queue</h3><p className="text-sm text-muted">Master video, audio, subtitles, artwork and technical delivery checks.</p></header>
          {titles.length ? titles.map((title) => (
            <article key={title.id} className="rounded-2xl border border-line bg-surface p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3"><div><h4 className="font-semibold">{title.name}</h4><p className="mt-1 text-xs text-muted">{title.language} · {title.year ?? "Year not recorded"} · {title.runtime_minutes ?? "Runtime not recorded"} min · {title.asset_count ?? 0} linked assets</p><p className="mt-1 text-xs text-muted">QC case: {title.qc_status ?? "Not yet recorded"}</p></div><a className="text-sm underline" href={"/title/" + encodeURIComponent(title.id)}>Open title</a></div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={review.isPending || !hasPermission(actor, "title.qc_review")} onClick={() => review.mutate({ data: { titleId: title.id, decision: "PASS", notes: "QC reviewer passed technical review." } })}>Pass QC → Legal</Button>
                <Button size="sm" variant="outline" disabled={review.isPending || !hasPermission(actor, "title.qc_review")} onClick={() => review.mutate({ data: { titleId: title.id, decision: "FAIL", notes: "QC reviewer returned title for technical corrections." } })}>Fail QC</Button>
              </div>
            </article>
          )) : !query.isPending && !query.isError ? <p className="rounded-xl border border-dashed border-line p-6 text-sm text-muted">No titles are currently awaiting technical QC.</p> : null}
        </section>
      ) : null}

      {actor.internalRole === "legal_reviewer" ? (
        <section className="space-y-3">
          <header><h3 className="font-display text-2xl font-semibold">Legal & Rights Queue</h3><p className="text-sm text-muted">Ownership, chain of title, executed agreements, territory, language, rights window and restrictions.</p></header>
          {titles.length ? titles.map((title) => (
            <article key={title.id} className="rounded-2xl border border-line bg-surface p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3"><div><h4 className="font-semibold">{title.name}</h4><p className="mt-1 text-xs text-muted">Legal case: {title.legal_status ?? "Not yet reviewed"}</p></div><a className="text-sm underline" href={"/title/" + encodeURIComponent(title.id)}>Open legal evidence</a></div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={review.isPending || !hasPermission(actor, "title.rights_review")} onClick={() => review.mutate({ data: { titleId: title.id, decision: "APPROVE", notes: "Legal reviewer approved after independent evidence review." } })}>Approve legal review</Button>
                <Button size="sm" variant="outline" disabled={review.isPending || !hasPermission(actor, "title.rights_review")} onClick={() => review.mutate({ data: { titleId: title.id, decision: "REJECT", notes: "Legal reviewer requires further evidence or correction." } })}>Return / Reject</Button>
              </div>
              <p className="text-xs text-muted">Legal approval is an internal Bridge decision. It is not a Buyer screening decision or Loop publication.</p>
            </article>
          )) : !query.isPending && !query.isError ? <p className="rounded-xl border border-dashed border-line p-6 text-sm text-muted">No titles are currently awaiting legal review.</p> : null}
        </section>
      ) : null}

      {actor.internalRole === "licensing_manager" ? (
        <section className="space-y-3">
          <header><h3 className="font-display text-2xl font-semibold">Commercial & Licensing Review</h3><p className="text-sm text-muted">Inspect each title's own territory, language, exploitation, validity, exclusivity and commercial terms. This role does not approve legal rights or publish titles.</p></header>
          {titles.length ? titles.map((title) => (
            <article key={title.id} className="rounded-2xl border border-line bg-surface p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3"><div><h4 className="font-semibold">{title.name}</h4><p className="mt-1 text-xs text-muted">{title.status} · Grant {title.grant_status ?? "not recorded"}</p></div><a className="text-sm underline" href={"/title/" + encodeURIComponent(title.id)}>Open licensing record</a></div>
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div><dt className="text-xs text-muted">Territories</dt><dd>{jsonLabel(title.territories)}</dd></div>
                <div><dt className="text-xs text-muted">Languages</dt><dd>{jsonLabel(title.languages)}</dd></div>
                <div><dt className="text-xs text-muted">Exploitation / Media</dt><dd>{jsonLabel(title.media)}</dd></div>
                <div><dt className="text-xs text-muted">Exclusivity</dt><dd>{title.exclusivity ?? "Not recorded"}</dd></div>
                <div><dt className="text-xs text-muted">Rights window</dt><dd>{title.window_start ?? "Not recorded"} → {title.window_end ?? "Not recorded"}</dd></div>
                <div className="sm:col-span-2"><dt className="text-xs text-muted">Commercial evidence</dt><dd className="mt-1 break-words text-xs">{jsonLabel(title.evidence)}</dd></div>
              </dl>
              <p className="text-xs text-muted">Read-only commercial review. Terms remain unapproved until the existing agreement and authorization workflow records the required approvals.</p>
            </article>
          )) : !query.isPending && !query.isError ? <p className="rounded-xl border border-dashed border-line p-6 text-sm text-muted">No titles are currently in the licensing review stages.</p> : null}
        </section>
      ) : null}

      {actor.internalRole === "finance" ? (
        <section className="space-y-3">
          <header><h3 className="font-display text-2xl font-semibold">Finance Review</h3><p className="text-sm text-muted">TVOD reconciliation snapshots and settlement evidence. Unverified records are not payout authorization.</p></header>
          {(data?.snapshots ?? []).length ? data!.snapshots!.map((snapshot) => (
            <article key={snapshot.id} className="rounded-2xl border border-line bg-surface p-4">
              <h4 className="font-semibold">{snapshot.title_name}</h4>
              <p className="mt-1 text-xs text-muted">{snapshot.period_start} → {snapshot.period_end} · {snapshot.status}</p>
              <pre className="mt-3 max-h-56 overflow-auto rounded-lg bg-elevated p-3 text-xs whitespace-pre-wrap">{JSON.stringify(snapshot.snapshot, null, 2)}</pre>
            </article>
          )) : !query.isPending && !query.isError ? <p className="rounded-xl border border-dashed border-line p-6 text-sm text-muted">No TVOD reconciliation snapshots are recorded for the finance queue.</p> : null}
        </section>
      ) : null}

      {review.isError ? <p role="alert" className="rounded-xl border border-line p-3 text-sm">Review action failed: {review.error instanceof Error ? review.error.message : "Unknown error"}</p> : null}
    </div>
  );
}
