import { useQuery } from "@tanstack/react-query";
import { listReviewerWorkspace } from "@/lib/bridge/admin-workstations";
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
type Payment = {
  id: string; title_id: string | null; title_name: string; purpose: string; provider: string;
  provider_order_id: string | null; provider_payment_id: string | null; amount_paise: string | number;
  currency: string; status: string; verified_at: string | null; created_at: string;
};
type Settlement = {
  id: string; title_id: string; title_name: string; revenue_received_paise: string | number;
  creator_payable_paise: string | number; investor_payable_paise: string | number;
  bridge_share_paise: string | number; currency: string; status: string;
  evidence_count: number; settled_at: string | null; created_at: string;
};
type WorkspaceData = { role: string; titles?: QueueTitle[]; snapshots?: Snapshot[]; payments?: Payment[]; settlements?: Settlement[] };

const roleLabels: Record<string, string> = {
  qc_reviewer: "QC Reviewer",
  legal_reviewer: "Legal Reviewer",
  licensing_manager: "Licensing Manager",
  finance: "Finance",
};

function formatMoney(paise: string | number, currency = "INR") {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 2 }).format(Number(paise ?? 0) / 100);
}
function statusTone(status: string) {
  return ["captured","verified","settled","reconciled"].includes(status.toLowerCase())
    ? "text-emerald-700 border-emerald-500/40"
    : ["failed","refunded","on_hold","reversed"].includes(status.toLowerCase())
      ? "text-amber-700 border-amber-500/40"
      : "text-muted border-line";
}

function jsonLabel(value: unknown) {
  if (value == null) return "Not recorded";
  return typeof value === "string" ? value : JSON.stringify(value);
}

export function ReviewerWorkspace({ actor }: { actor: BridgeActor }) {
  const query = useQuery({
    queryKey: ["bridge-reviewer-workspace", actor.userId, actor.internalRole],
    queryFn: () => listReviewerWorkspace(),
    retry: 1,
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
              <p className="text-xs text-muted">Record the QC decision in the title workspace after checking the current verified master and artwork. This queue cannot approve or fail a title.</p>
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
              <p className="text-xs text-muted">Review assigned private evidence in the title workspace. Rights approval requires owner acceptance and independent evidence verification.</p>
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
        <section className="space-y-5">
          <header><h3 className="font-display text-2xl font-semibold">Finance Review</h3><p className="text-sm text-muted">Payments, recorded refunds/statuses, title settlements and TVOD reconciliation evidence. This workspace is read-only; a record is not payout authorization.</p></header>
          <div className="grid gap-3 sm:grid-cols-3">
            <article className="rounded-xl border border-line p-4"><p className="text-xs text-muted">Payment records</p><p className="mt-1 text-2xl font-semibold">{(data?.payments ?? []).length}</p></article>
            <article className="rounded-xl border border-line p-4"><p className="text-xs text-muted">Settlement records</p><p className="mt-1 text-2xl font-semibold">{(data?.settlements ?? []).length}</p></article>
            <article className="rounded-xl border border-line p-4"><p className="text-xs text-muted">TVOD snapshots</p><p className="mt-1 text-2xl font-semibold">{(data?.snapshots ?? []).length}</p></article>
          </div>
          <div className="space-y-3">
            <h4 className="font-semibold">Payment ledger</h4>
            {(data?.payments ?? []).length ? data!.payments!.map((payment) => (
              <article key={payment.id} className="rounded-2xl border border-line bg-surface p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div><h5 className="font-semibold">{payment.title_name}</h5><p className="mt-1 text-xs text-muted">{payment.purpose} · {payment.provider} · {payment.created_at}</p></div>
                  <span className={`rounded-full border px-2 py-1 text-xs ${statusTone(payment.status)}`}>{payment.status}</span>
                </div>
                <p className="mt-2 text-lg font-semibold">{formatMoney(payment.amount_paise, payment.currency)}</p>
                <p className="mt-1 break-all text-xs text-muted">Order: {payment.provider_order_id ?? "Not recorded"} · Payment: {payment.provider_payment_id ?? "Not recorded"}</p>
                <p className="mt-1 text-xs text-muted">Provider verification: {payment.verified_at ?? "Not recorded"}</p>
              </article>
            )) : <p className="rounded-xl border border-dashed border-line p-5 text-sm text-muted">No payment records are currently recorded.</p>}
          </div>
          <div className="space-y-3">
            <h4 className="font-semibold">Title settlements</h4>
            {(data?.settlements ?? []).length ? data!.settlements!.map((settlement) => (
              <article key={settlement.id} className="rounded-2xl border border-line bg-surface p-4">
                <div className="flex flex-wrap items-start justify-between gap-3"><div><h5 className="font-semibold">{settlement.title_name}</h5><p className="mt-1 text-xs text-muted">Created {settlement.created_at} · Evidence records {settlement.evidence_count}</p></div><span className={`rounded-full border px-2 py-1 text-xs ${statusTone(settlement.status)}`}>{settlement.status}</span></div>
                <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                  <div><p className="text-xs text-muted">Revenue received</p><p className="font-semibold">{formatMoney(settlement.revenue_received_paise, settlement.currency)}</p></div>
                  <div><p className="text-xs text-muted">Creator payable</p><p className="font-semibold">{formatMoney(settlement.creator_payable_paise, settlement.currency)}</p></div>
                  <div><p className="text-xs text-muted">Investor payable</p><p className="font-semibold">{formatMoney(settlement.investor_payable_paise, settlement.currency)}</p></div>
                  <div><p className="text-xs text-muted">Bridge share</p><p className="font-semibold">{formatMoney(settlement.bridge_share_paise, settlement.currency)}</p></div>
                </div>
                <p className="mt-2 text-xs text-muted">Settled at: {settlement.settled_at ?? "Not recorded"}</p>
              </article>
            )) : <p className="rounded-xl border border-dashed border-line p-5 text-sm text-muted">No title settlement records are currently recorded.</p>}
          </div>
          <div className="space-y-3">
            <h4 className="font-semibold">TVOD reconciliation snapshots</h4>
            {(data?.snapshots ?? []).length ? data!.snapshots!.map((snapshot) => (
              <article key={snapshot.id} className="rounded-2xl border border-line bg-surface p-4">
                <h5 className="font-semibold">{snapshot.title_name}</h5>
                <p className="mt-1 text-xs text-muted">{snapshot.period_start} → {snapshot.period_end} · {snapshot.status}</p>
                <pre className="mt-3 max-h-56 overflow-auto rounded-lg bg-elevated p-3 text-xs whitespace-pre-wrap">{JSON.stringify(snapshot.snapshot, null, 2)}</pre>
              </article>
            )) : <p className="rounded-xl border border-dashed border-line p-5 text-sm text-muted">No TVOD reconciliation snapshots are recorded.</p>}
          </div>
          <p className="rounded-xl border border-line p-4 text-xs text-muted">Tax and provider-fee amounts are shown only if persisted in a source record. The current payment and settlement projections do not provide separate tax/provider-fee fields, so no such amounts are inferred. A payment status such as refunded is displayed as recorded; it is not independently verified by this workspace.</p>
        </section>
      ) : null}

    </div>
  );
}
