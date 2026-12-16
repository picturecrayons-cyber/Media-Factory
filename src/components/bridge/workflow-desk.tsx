import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getTitleWorkflow,
  getTitleRevenue,
  recordSettlementEvidence,
  reviewTitleWorkflow,
} from "@/lib/bridge/workflow";
import { approveBridgeDigitalLicense, attachDraftEvidence } from "@/lib/bridge/title-licensing";
import { advanceTitle } from "@/lib/bridge/titles";
import {
  authorizeLoopPublication,
  getLoopPublication,
  revokeLoopPublication,
  suspendLoopPublication,
} from "@/lib/bridge/loop-publication";
import { hasPermission, canOperateOnTitle } from "@/lib/bridge/rbac";
import { publicationIsActive } from "@/lib/bridge/workflow-policy";
import type { BridgeActor } from "@/lib/bridge/session";
import type { BridgeTitle } from "@/lib/bridge/types";

type LinkedTitleDocument = {
  document_id: string;
  evidence_type: string;
  document_type: string;
  file_name: string;
  status: string;
  verified_at: string | null;
  revoked_at: string | null;
  checksum_sha256: string | null;
  legal_review_decision: string | null;
  legal_reviewed_at: string | null;
};

type GrantEvidenceRecord = {
  agreementReference?: string;
  ownershipReference?: string;
  declarationReference?: string;
  verificationStatus?: string;
  type?: string;
  scope?: string;
  note?: string;
  source?: string;
  declarant?: string;
  recorded_at?: string;
  commercialTerms?: {
    rightsOwnerSharePct?: number;
    distributorSharePct?: number;
    exploitationModel?: string;
    agreementVersion?: string;
  };
};

function summarizeGrantEvidence(
  records: GrantEvidenceRecord[] | undefined,
  documents: LinkedTitleDocument[] = [],
) {
  const entries = records ?? [];
  const agreement = entries.find((entry) => entry.agreementReference?.trim());
  const ownership = entries.find((entry) => entry.ownershipReference?.trim());
  const declaration = entries.find((entry) => entry.declarationReference?.trim());
  const terms = entries.find((entry) => entry.commercialTerms)?.commercialTerms;
  const agreementDocument = documents.find((document) =>
    ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.evidence_type) &&
    document.status === "VERIFIED" && !document.revoked_at,
  );
  const ownershipDocument = documents.find((document) =>
    document.evidence_type === "OWNERSHIP_CHAIN_OF_TITLE" &&
    document.status === "VERIFIED" && !document.revoked_at,
  );
  return {
    entries,
    agreementReference: agreement?.agreementReference?.trim() ?? agreementDocument?.document_id ?? "",
    ownershipReference: ownership?.ownershipReference?.trim() ?? ownershipDocument?.document_id ?? "",
    declarationReference: declaration?.declarationReference?.trim() ?? "",
    agreementDocument,
    ownershipDocument,
    commercialTerms: terms,
  };
}

function safeDateLabel(value: string | null | undefined) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString() : "Not recorded";
}

const stages = ["Prepare", "Business", "Distribution", "Revenue"] as const;
export function WorkflowDesk({ title, actor }: { title: BridgeTitle; actor: BridgeActor }) {
  const [stage, setStage] = useState<(typeof stages)[number]>("Prepare");
  const [settlementRef, setSettlementRef] = useState("");
  const [invoiceRef, setInvoiceRef] = useState("");
  const [statementRef, setStatementRef] = useState("");
  const [settlementAmount, setSettlementAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const qc = useQueryClient();
  const workflow = useQuery({
    queryKey: ["title-workflow", title.id, actor.userId, actor.internalRole ?? actor.accountType],
    queryFn: () => getTitleWorkflow({ data: { titleId: title.id } }),
    enabled: Boolean(actor.internalRole) || actor.accountType !== "buyer",
  });
  const publication = useQuery({
    queryKey: ["loop-pub", title.id, actor.userId],
    queryFn: () => getLoopPublication({ data: { bridgeTitleId: title.id } }),
    enabled: Boolean(actor.internalRole) || actor.accountType !== "buyer",
  });
  const canFinance = canOperateOnTitle(actor, title, "title.read_own", "finance.read");
  const revenue = useQuery({
    queryKey: ["title-revenue", title.id, actor.userId, actor.internalRole ?? actor.accountType],
    queryFn: () => getTitleRevenue({ data: { titleId: title.id } }),
    enabled: stage === "Revenue" && canFinance,
  });
  const action = useMutation({
    mutationFn: async (run: () => Promise<unknown>) => run(),
    onSuccess: async () => {
      setError("");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["title-workflow", title.id] }),
        qc.invalidateQueries({ queryKey: ["bridge-title", title.id] }),
        qc.invalidateQueries({ queryKey: ["loop-pub", title.id] }),
        qc.invalidateQueries({ queryKey: ["bridge-titles"] }),
        qc.invalidateQueries({ queryKey: ["loop-publication-readiness"] }),
        qc.invalidateQueries({ queryKey: ["bridge-audit"] }),
        qc.invalidateQueries({ queryKey: ["title-revenue", title.id] }),
      ]);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Action failed"),
  });
  const [selectedGrantByAgreement, setSelectedGrantByAgreement] = useState<Record<string, string>>({});
  function downloadStatement() {
    const safe = (v: string) =>
      '"' + (/^[=+@-]/.test(v) ? "'" : "") + v.replaceAll('"', '""') + '"';
    const lines = [
      ["Payment", "Purchased at", "Captured paise", "Currency", "Rights holder gross share paise", "Loop gross share paise", "Reconciliation"],
      ...(revenue.data?.receipts ?? []).map((r) => [
        r.paymentId,
        r.purchasedAt,
        r.amountPaise === null ? "" : String(r.amountPaise),
        r.currency ?? "",
        r.grossProducerSharePaise === null ? "" : String(r.grossProducerSharePaise),
        r.grossLoopCommissionPaise === null ? "" : String(r.grossLoopCommissionPaise),
        r.amountPaise === null
          ? "Amount evidence missing"
          : "Gross captured; fees/tax/refunds require reconciliation",
      ]),
    ];
    const url = URL.createObjectURL(
      new Blob([lines.map((row) => row.map(safe).join(",")).join("\n")], {
        type: "text/csv;charset=utf-8",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `bridge-${title.id}-receipts.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }
  const grants = workflow.data?.grants ?? [];
  const linkedDocuments = (workflow.data?.documents ?? []) as LinkedTitleDocument[];
  const latestGrant = grants[0];
  const latestGrantEvidence = summarizeGrantEvidence(latestGrant?.evidence, linkedDocuments);
  const grantsByAgreement = grants.reduce<Record<string, typeof grants>>((groups, grant) => {
    const reference = summarizeGrantEvidence(grant.evidence).agreementReference || "Not recorded";
    (groups[reference] ??= []).push(grant);
    return groups;
  }, {});
  const valid = grants.find((g) => g.status === "VALID" && new Date(g.window_end) > new Date());
  const pub = publication.data?.publication;
  const button = (label: string, run: () => Promise<unknown>, disabled = false) => (
    <button
      type="button"
      className="rounded-lg border border-line px-4 py-2 text-sm disabled:opacity-50"
      disabled={action.isPending || disabled}
      onClick={() => action.mutate(run)}
    >
      {label}
    </button>
  );
  const input = (label: string, value: string, set: (v: string) => void, type = "text") => (
    <label className="grid gap-1 text-sm">
      {label}
      <input
        type={type}
        value={value}
        onChange={(e) => set(e.target.value)}
        className="rounded-lg border border-line bg-elevated p-2"
        required
      />
    </label>
  );
  if (actor.accountType === "buyer" && !actor.internalRole) return null;
  return (
    <section className="space-y-4 rounded-2xl border border-line bg-surface p-5">
      {actor.internalRoleAssignmentInvalid ? (
        <p role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
          This profile has a stored Super Admin assignment that does not match its Studio account type.
          Bridge has restricted this session to account-level permissions, so Super Admin-only rights
          fields are hidden. Have an authorized administrator correct the account-role assignment;
          do not change title rights or evidence to work around this restriction.
        </p>
      ) : null}
      <h2 className="font-display text-xl">Title operations</h2>
      <nav className="flex flex-wrap gap-2" aria-label="Operational workflow">
        {stages.map((s) => (
          <button
            type="button"
            key={s}
            aria-pressed={stage === s}
            className={`rounded-full border border-line px-4 py-2 text-sm ${stage === s ? "bg-fg text-bg" : ""}`}
            onClick={() => setStage(s)}
          >
            {s}
          </button>
        ))}
      </nav>
      {error ? (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      ) : null}
      {workflow.isPending ? (
        <p>Loading workflow…</p>
      ) : workflow.isError ? (
        <p role="alert">
          Workflow unavailable: {workflow.error.message} {button("Retry", () => workflow.refetch())}
        </p>
      ) : (
        <>
          {stage === "Prepare" ? (
            <div className="space-y-3">
              <p role="status" aria-live="polite">
                {title.status === "QC_REVIEW" && !hasPermission(actor, "title.qc_review")
                  ? "Submitted successfully. Your title is now in the Bridge QC queue. No further Studio action is needed unless QC requests changes."
                  : title.status === "PREPARING" || title.status === "UPLOADING" || title.status === "DRAFT"
                    ? "Step 1: upload the main film. Step 2: keep the posters. Step 3: submit for QC. QC is not reviewed yet."
                    : `Lifecycle: ${title.status}. QC: ${workflow.data?.qc?.status ?? "Not reviewed"}.`}
              </p>
              {canOperateOnTitle(actor, title, "title.advance_upload", "title.ingest_internal") &&
              ["DRAFT", "UPLOADING", "PREPARING"].includes(title.status)
                ? button(
                    title.status === "DRAFT"
                      ? "Start ingest"
                      : title.status === "UPLOADING"
                        ? "Prepare package"
                        : "Submit for QC",
                    () =>
                      advanceTitle({
                        data: {
                          id: title.id,
                          to:
                            title.status === "DRAFT"
                              ? "UPLOADING"
                              : title.status === "UPLOADING"
                                ? "PREPARING"
                                : "QC_REVIEW",
                        },
                      }),
                  )
                : null}
              {title.status === "QC_REVIEW" && hasPermission(actor, "title.qc_review") ? (
                <>
                  {input(
                    "Technical review findings (include playback/codec checks)",
                    note,
                    setNote,
                  )}
                  {button("Approve QC", () =>
                    reviewTitleWorkflow({
                      data: { titleId: title.id, stage: "QC", decision: "APPROVE", note },
                    }),
                  )}
                  {button("Return for correction", () =>
                    reviewTitleWorkflow({
                      data: { titleId: title.id, stage: "QC", decision: "REJECT", note },
                    }),
                  )}
                </>
              ) : null}
              {workflow.data?.qc?.reviewer_findings.map((f, i) => (
                <p key={i} className="text-sm">
                  {f.note}
                </p>
              ))}
            </div>
          ) : null}
          
          {stage === "Business" ? (
            !actor.internalRole ? (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <SummaryMetric label="QC" value={workflow.data?.qc?.status ?? "Pending"} />
                <SummaryMetric label="Rights review" value={workflow.data?.legal?.status ?? "Pending"} />
                <SummaryMetric label="Agreement" value={latestGrantEvidence.agreementReference ? "Recorded" : "Pending"} />
                <SummaryMetric label="Ownership evidence" value={latestGrantEvidence.ownershipReference ? "Recorded" : "Pending"} />
                <SummaryMetric label="Valid licence" value={valid ? "Active" : "Not active"} />
                <SummaryMetric label="Distribution" value={pub?.authorizationStatus ?? "Pending"} />
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-muted">Internal review status. Approval actions remain restricted to authorized reviewer roles.</p>
                {actor.internalRole === "super_admin" ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <SummaryMetric label="Agreement" value={latestGrantEvidence.agreementReference ? "Recorded" : "Pending"} />
                    <SummaryMetric label="Ownership evidence" value={latestGrantEvidence.ownershipReference ? "Recorded" : "Pending"} />
                    <SummaryMetric label="QC" value={workflow.data?.qc?.status ?? "Pending"} />
                    <SummaryMetric label="Legal review" value={workflow.data?.legal?.status ?? "Pending"} />
                  </div>
                ) : <p className="text-sm">Open the designated internal review desk for authorized actions.</p>}
              </div>
            )
          ) : null}

          {stage === "Distribution" ? (
            !actor.internalRole ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <SummaryMetric label="From" value="Crayons Bridge" />
                <SummaryMetric label="To" value="Crayons Loop" />
                <SummaryMetric label="Licence" value={valid ? "Active" : "Waiting for approval"} />
                <SummaryMetric label="Release" value={pub?.authorizationStatus ?? "Pending"} />
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-sm">Destination: Crayons Loop · Licence: {valid ? "Active" : "Not active"} · Publication: {pub?.authorizationStatus ?? "Pending"}.</p>
                {hasPermission(actor, "loop.publish") ? button("Authorize Loop publication", () => authorizeLoopPublication({ data: { titleId: title.id } })) : null}
                {hasPermission(actor, "loop.revoke") ? button("Revoke publication", () => revokeLoopPublication({ data: { titleId: title.id } })) : null}
                {hasPermission(actor, "loop.publish") ? button("Suspend publication", () => suspendLoopPublication({ data: { titleId: title.id } })) : null}
              </div>
            )
          ) : null}

          {stage === "Revenue" ? (
            !canFinance ? (
              <p className="text-sm text-muted">No revenue data available for this account.</p>
            ) : revenue.isPending ? (
              <p>Loading revenue…</p>
            ) : revenue.isError ? (
              <p role="alert">Revenue unavailable: {revenue.error.message}</p>
            ) : (
              <div className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-3">
                  <SummaryMetric label="Payments" value={String(revenue.data?.receipts.length ?? 0)} />
                  <SummaryMetric label="Captured gross" value={formatMoneyPaise((revenue.data?.receipts ?? []).reduce((sum, row) => sum + (row.amountPaise ?? 0), 0))} />
                  <SummaryMetric label="Settlement" value="Reconciliation pending" />
                </div>
                <p className="text-xs text-muted">From: Buyer payments · To: Rights holder / distributor. Captured gross is not a confirmed payout.</p>
                <button type="button" className="rounded-lg border border-line p-2 text-sm" onClick={downloadStatement}>Download statement</button>
                {hasPermission(actor, "finance.record_settlement") ? (
                  <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => {
                    event.preventDefault();
                    action.mutate(() => recordSettlementEvidence({ data: {
                      titleId: title.id, reference: settlementRef, invoiceReference: invoiceRef,
                      statementReference: statementRef, amountPaise: Math.round(Number(settlementAmount) * 100),
                    } }));
                  }}>
                    <p className="sm:col-span-2 text-sm">Record external settlement evidence. This does not transfer funds.</p>
                    {input("Transfer reference", settlementRef, setSettlementRef)}
                    {input("Invoice reference", invoiceRef, setInvoiceRef)}
                    {input("Statement reference", statementRef, setStatementRef)}
                    {input("Amount INR", settlementAmount, setSettlementAmount, "number")}
                    <button className="rounded-lg border border-line p-2" disabled={action.isPending}>Record evidence</button>
                  </form>
                ) : null}
                {revenue.data?.settlementEvidence.map((row) => (
                  <p key={row.id} className="text-xs text-muted">External settlement evidence · Unverified · ₹{(row.details.amountPaise / 100).toFixed(0)}</p>
                ))}
                {!revenue.data?.receipts.length ? <p className="text-sm text-muted">No captured payments yet.</p> : null}
              </div>
            )
          ) : null}
        </>
      )}
    </section>
  );
}

function SummaryMetric({ label, value }: { label: string; value: string }) {
  return <article className="rounded-xl border border-line bg-elevated/40 p-4"><p className="text-xs text-muted">{label}</p><p className="mt-1 text-base font-semibold tabular-nums">{value}</p></article>;
}
function formatMoneyPaise(paise: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(paise / 100);
}
