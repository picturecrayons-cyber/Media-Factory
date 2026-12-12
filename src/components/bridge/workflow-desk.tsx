import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getTitleWorkflow,
  getTitleRevenue,
  recordSettlementEvidence,
  reviewTitleWorkflow,
} from "@/lib/bridge/workflow";
import { approveBridgeDigitalLicense, attachDraftEvidence } from "@/lib/bridge/title-licensing";
import { getFounderRightsApprovals, recordFounderRightsApproval } from "@/lib/bridge/founder-rights-approvals";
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
  // Internal reviewers see only the workflow stage assigned to their role.
  // Creator, Studio, Admin and Super Admin retain the existing full title workflow.
  const reviewerStage: (typeof stages)[number] | null =
    actor.internalRole === "qc_reviewer" ? "Prepare" :
    actor.internalRole === "legal_reviewer" || actor.internalRole === "licensing_manager" ? "Business" :
    actor.internalRole === "finance" ? "Revenue" : null;
  const visibleStages: readonly (typeof stages)[number][] = reviewerStage ? [reviewerStage] : stages;
  const [stage, setStage] = useState<(typeof stages)[number]>(reviewerStage ?? "Prepare");
  const [settlementRef, setSettlementRef] = useState("");
  const [invoiceRef, setInvoiceRef] = useState("");
  const [statementRef, setStatementRef] = useState("");
  const [settlementAmount, setSettlementAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const qc = useQueryClient();
  const workflow = useQuery({
    queryKey: ["title-workflow", title.id],
    queryFn: () => getTitleWorkflow({ data: { titleId: title.id } }),
    enabled: Boolean(actor.internalRole) || actor.accountType !== "buyer",
  });
  const founderApprovals = useQuery({
    queryKey: ["founder-rights-approvals", title.id],
    queryFn: () => getFounderRightsApprovals({ data: { titleId: title.id } }),
    enabled: actor.internalRole === "super_admin" && title.id === "f15e0a5385aaf8365f6ad730de747da0",
  });
  const publication = useQuery({
    queryKey: ["loop-pub", title.id],
    queryFn: () => getLoopPublication({ data: { bridgeTitleId: title.id } }),
    enabled: Boolean(actor.internalRole) || actor.accountType !== "buyer",
  });
  const canFinance = canOperateOnTitle(actor, title, "title.read_own", "finance.read");
  const revenue = useQuery({
    queryKey: ["title-revenue", title.id],
    queryFn: () => getTitleRevenue({ data: { titleId: title.id } }),
    enabled: stage === "Revenue" && canFinance,
  });
  const action = useMutation({
    mutationFn: async (run: () => Promise<unknown>) => run(),
    onSuccess: async () => {
      setError("");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["title-workflow", title.id] }),
        qc.invalidateQueries({ queryKey: ["founder-rights-approvals", title.id] }),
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
  const [selectedOwnershipDocument, setSelectedOwnershipDocument] = useState("");
  const [selectedAgreementDocument, setSelectedAgreementDocument] = useState("");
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
  const attachableOwnershipDocuments = linkedDocuments.filter((document) => document.evidence_type === "OWNERSHIP_CHAIN_OF_TITLE" && document.status === "VERIFIED" && !document.revoked_at);
  const attachableAgreementDocuments = linkedDocuments.filter((document) => ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.evidence_type) && document.status === "VERIFIED" && !document.revoked_at);
  const canAttachDraftEvidence = !actor.internalRole && ["independent_creator", "studio"].includes(actor.accountType) && canOperateOnTitle(actor, title, "title.update_own", "title.license");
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
        {visibleStages.map((s) => (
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
            <div className="space-y-4">
              {actor.internalRole === "super_admin" ? (
                <section className="space-y-3 rounded-xl border border-line p-4" aria-labelledby="auto-rights-snapshot">
                  <div>
                    <h3 id="auto-rights-snapshot" className="font-semibold">Automatically loaded title and rights record</h3>
                    <p className="text-xs text-muted">Read-only snapshot from the canonical title, rights-grant and reviewer records. Missing evidence stays pending.</p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {[
                      ["Film title", title.name || "Pending", "Canonical title record", Boolean(title.name)],
                      ["Title owner", workflow.data?.owner?.organization_name || workflow.data?.owner?.display_name || `${title.ownerAccountType === "studio" ? "Studio" : "Creator"} · ${title.ownerUserId}`, `Canonical owner profile · ${title.ownerAccountType === "studio" ? "Studio" : "Creator"}`, Boolean(title.ownerUserId)],
                      ["Language", title.language || "Pending", "Title metadata", Boolean(title.language)],
                      ["Territory", latestGrant?.territories?.join(", ") || "Pending", "Saved rights grant", Boolean(latestGrant?.territories?.length)],
                      ["Exclusivity", latestGrant?.exclusivity || "Pending", "Saved rights grant", Boolean(latestGrant?.exclusivity)],
                      ["Revenue split", latestGrantEvidence.commercialTerms
                        ? `${latestGrantEvidence.commercialTerms.rightsOwnerSharePct ?? "?"}% rights holder / ${latestGrantEvidence.commercialTerms.distributorSharePct ?? "?"}% distributor`
                        : "Pending", "Recorded commercial terms · all evidence entries", Boolean(latestGrantEvidence.commercialTerms?.rightsOwnerSharePct !== undefined && latestGrantEvidence.commercialTerms?.distributorSharePct !== undefined)],
                      ["Exploitation model", latestGrantEvidence.commercialTerms?.exploitationModel || "Pending", "Recorded commercial terms · all evidence entries", Boolean(latestGrantEvidence.commercialTerms?.exploitationModel)],
                      ["Start date", safeDateLabel(latestGrant?.window_start), "Saved rights-grant window", Boolean(latestGrant?.window_start && safeDateLabel(latestGrant.window_start) !== "Not recorded")],
                      ["End date", safeDateLabel(latestGrant?.window_end), "Saved rights-grant window", Boolean(latestGrant?.window_end && safeDateLabel(latestGrant.window_end) !== "Not recorded")],
                      ["Agreement reference", latestGrantEvidence.agreementReference || "Pending", latestGrantEvidence.agreementDocument ? `Verified linked document · Legal ${latestGrantEvidence.agreementDocument.legal_review_decision ?? "review pending"}` : "Saved grant evidence · documentary verification separate", Boolean(latestGrantEvidence.agreementReference)],
                      ["Ownership reference", latestGrantEvidence.ownershipReference || "Pending", latestGrantEvidence.ownershipDocument ? `Verified linked document · Legal ${latestGrantEvidence.ownershipDocument.legal_review_decision ?? "review pending"}` : "Saved grant evidence · documentary verification separate", Boolean(latestGrantEvidence.ownershipReference)],
                      ["Owner declaration reference", latestGrantEvidence.declarationReference || "Not recorded", "Founder declaration only · not chain-of-title evidence", Boolean(latestGrantEvidence.declarationReference)],
                      ["QC reviewer status", workflow.data?.qc?.status || "Pending", "Latest QC reviewer record", Boolean(workflow.data?.qc?.status)],
                      ["Legal reviewer status", workflow.data?.legal?.status || "Pending", "Latest Legal reviewer record", Boolean(workflow.data?.legal?.status)],
                    ].map(([label, value, source, present]) => (
                      <div key={String(label)} className="rounded-lg bg-elevated p-3">
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs text-muted">{label}</span>
                          <span className={`text-xs font-medium ${present ? "text-emerald-600" : "text-amber-600"}`}>{!present ? "Pending" : label === "QC reviewer status" && value === "PASSED" || label === "Legal reviewer status" && value === "APPROVED" ? "Verified" : "Recorded · not verified"}</span>
                        </div>
                        <p className="mt-1 break-words text-sm font-medium">{value}</p>
                        <p className="mt-1 text-xs text-muted">Source: {source}</p>
                      </div>
                    ))}
                  </div>
                  {linkedDocuments.length ? (
                    <div className="space-y-2 rounded-lg border border-line p-3">
                      <h4 className="text-sm font-semibold">Linked title documents</h4>
                      {linkedDocuments.map((document) => (
                        <article key={document.document_id} className="border-t border-line pt-2 text-xs">
                          <p className="font-medium">{document.file_name} · {document.document_type}</p>
                          <p className="break-all text-muted">Reference: {document.document_id}</p>
                          <p className="text-muted">Document status: {document.status} · Legal evidence decision: {document.legal_review_decision ?? "PENDING"}</p>
                          {document.verified_at ? <p className="text-muted">Document verified: {safeDateLabel(document.verified_at)}</p> : null}
                        </article>
                      ))}
                    </div>
                  ) : null}
                  {latestGrantEvidence.entries.length ? (
                    <div className="space-y-2 rounded-lg border border-line p-3">
                      <h4 className="text-sm font-semibold">Saved evidence history</h4>
                      {latestGrantEvidence.entries.map((entry, index) => (
                        <article key={`${latestGrant?.id ?? "grant"}-${index}`} className="border-t border-line pt-2 text-xs">
                          <p className="font-medium">{entry.type || "Evidence record"} · {entry.verificationStatus || "Verification status not recorded"}</p>
                          {entry.scope ? <p className="mt-1">{entry.scope}</p> : null}
                          {entry.declarationReference ? <p className="mt-1 break-all">Declaration reference: {entry.declarationReference}</p> : null}
                          {entry.note ? <p className="mt-1">{entry.note}</p> : null}
                          {entry.source ? <p className="mt-1 text-muted">Source: {entry.source}</p> : null}
                        </article>
                      ))}
                    </div>
                  ) : null}
                  <p className="text-xs text-muted">{title.id === "f15e0a5385aaf8365f6ad730de747da0" ? "Recorded means a value exists in the source record; it does not certify the underlying document. The Founder two-gate acknowledgement records the Founder’s own decision; it does not verify missing documents, activate a licence or publish to Loop." : "“Recorded” means a value exists in the source record; it does not certify the underlying document. Owner declarations are not substitutes for executed agreements or chain-of-title documents. Owner acceptance, independent legal approval and Loop publication remain separate gates."}</p>
                </section>
              ) : null}

              {input(title.id === "f15e0a5385aaf8365f6ad730de747da0" ? "Founder approval note" : "Legal review note", note, setNote)}
              <p className="text-xs text-muted" aria-live="polite">
                {note.trim().length < 8
                  ? `Enter at least 8 characters (${note.trim().length}/8).`
                  : "Review note meets the minimum length."}
              </p>
              {Object.entries(grantsByAgreement).map(([reference, agreementGrants]) => {
                const selectedId = selectedGrantByAgreement[reference] ?? agreementGrants[0]?.id ?? "";
                const selectedGrant = agreementGrants.find((grant) => grant.id === selectedId) ?? agreementGrants[0];
                const founderGrantApprovals = founderApprovals.data?.approvals.filter((row) => row.grant_id === selectedGrant?.id) ?? [];
                const founderOwnershipApproval = founderGrantApprovals.find((row) => row.approval_gate === "OWNERSHIP");
                const founderLegalScopeApproval = founderGrantApprovals.find((row) => row.approval_gate === "LEGAL_SCOPE");
                const founderReadiness = founderApprovals.data?.readinessByGrant?.[selectedGrant?.id ?? ""];
                return (
                  <section key={reference} className="space-y-3 rounded-xl border border-line p-3">
                    <div>
                      <h3 className="font-medium">Agreement: {reference}</h3>
                      <p className="text-xs text-muted">
                        {agreementGrants.length} license records · Select one record to review
                      </p>
                    </div>
                    <label className="grid gap-1 text-sm">
                      Choose license record
                      <select
                        value={selectedGrant?.id ?? ""}
                        onChange={(event) =>
                          setSelectedGrantByAgreement((current) => ({
                            ...current,
                            [reference]: event.target.value,
                          }))
                        }
                        className="w-full rounded-lg border border-line bg-elevated p-3"
                      >
                        {agreementGrants.map((grant, index) => (
                          <option key={grant.id} value={grant.id}>
                            {index + 1}. {grant.status} · {grant.exclusivity} · {grant.languages.join(", ")} · {safeDateLabel(grant.window_start)}
                          </option>
                        ))}
                      </select>
                    </label>
                    {selectedGrant ? (
                      <article className="space-y-3 rounded-lg bg-elevated p-3">
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <span className="font-semibold">{selectedGrant.status}</span>
                          <span>· {selectedGrant.exclusivity}</span>
                          <span>· {selectedGrant.territories.join(", ")}</span>
                          <span>· {selectedGrant.languages.join(", ")}</span>
                        </div>
                        <p className="text-xs text-muted">
                          {safeDateLabel(selectedGrant.window_start)} → {safeDateLabel(selectedGrant.window_end)}
                        </p>
                        <p className="break-all text-xs text-muted">Grant record: {selectedGrant.id}</p>
                        {title.id === "f15e0a5385aaf8365f6ad730de747da0" && actor.internalRole === "super_admin" ? (
                          <section className="space-y-3 rounded-lg border border-line bg-surface p-3" aria-labelledby="founder-rights-approvals">
                            <div>
                              <h4 id="founder-rights-approvals" className="text-sm font-semibold">Founder-controlled rights approvals</h4>
                              <p className="text-xs text-muted">Both gates are completed separately by the same authenticated Founder account. These acknowledgements do not change the grant status, activate a licence or publish to Loop.</p>
                            </div>
                            {founderApprovals.isPending ? <p className="text-xs text-muted">Loading Founder approval history…</p> : null}
                            {founderApprovals.isError ? <p role="alert" className="text-xs text-red-500">Founder approval history unavailable: {founderApprovals.error.message}</p> : null}
                            <div className="space-y-3">
                              <div className="rounded-lg border border-line p-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <strong className="text-sm">Gate 1 — Founder Ownership Approval</strong>
                                  <span className="text-xs">{founderReadiness?.ownershipCurrent ? "Recorded" : "Pending"}</span>
                                </div>
                                <p className="mt-1 text-xs text-muted">Confirms the Founder’s ownership assertion and the existing ownership declaration recorded for this title.</p>
                                {founderOwnershipApproval ? <p className="mt-1 text-xs text-muted">Latest record: {founderOwnershipApproval.approved_by} · {safeDateLabel(founderOwnershipApproval.approved_at)}</p> : null}
                                {!founderReadiness?.ownershipDeclarationFound ? <p className="mt-1 text-xs text-amber-600">Blocked: the existing Founder ownership declaration was not found in this grant’s evidence.</p> : null}
                                {button(
                                  founderReadiness?.ownershipCurrent ? "Gate 1 recorded" : "Record Gate 1 — Founder Ownership Approval",
                                  () => recordFounderRightsApproval({ data: { titleId: title.id, grantId: selectedGrant.id, gate: "OWNERSHIP", note } }),
                                  !founderReadiness?.ownershipDeclarationFound || founderReadiness?.ownershipCurrent || note.trim().length < 8 || founderApprovals.isPending,
                                )}
                              </div>
                              <div className="rounded-lg border border-line p-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <strong className="text-sm">Gate 2 — Founder Legal-Scope Approval</strong>
                                  <span className="text-xs">{founderReadiness?.legalScopeCurrent ? "Recorded" : "Pending"}</span>
                                </div>
                                <p className="mt-1 text-xs text-muted">The same Founder confirms the exact language, territory, Loop platform, exclusivity, revenue split, exploitation model and validity period, accepting responsibility for that internal decision.</p>
                                {founderLegalScopeApproval ? <p className="mt-1 text-xs text-muted">Latest record: {founderLegalScopeApproval.approved_by} · {safeDateLabel(founderLegalScopeApproval.approved_at)}</p> : null}
                                {!founderReadiness?.ownershipCurrent ? <p className="mt-1 text-xs text-amber-600">Blocked until Gate 1 is recorded for this exact ownership declaration.</p> : null}
                                {founderReadiness?.legalScopeBlockers?.length ? (
                                  <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-amber-600">
                                    {founderReadiness.legalScopeBlockers.map((blocker) => <li key={blocker}>{blocker}</li>)}
                                  </ul>
                                ) : null}
                                {button(
                                  founderReadiness?.legalScopeCurrent ? "Gate 2 recorded" : "Record Gate 2 — Founder Legal-Scope Approval",
                                  () => recordFounderRightsApproval({ data: { titleId: title.id, grantId: selectedGrant.id, gate: "LEGAL_SCOPE", note } }),
                                  !founderReadiness?.ownershipCurrent || Boolean(founderReadiness?.legalScopeBlockers?.length) || founderReadiness?.legalScopeCurrent || note.trim().length < 8 || founderApprovals.isPending,
                                )}
                              </div>
                            </div>
                            <p className="text-xs text-muted">A scope change makes the earlier approval stale and requires a new confirmation. No independent Legal Reviewer approval is part of these two Founder gates. Licence activation and Loop publication remain separate, manual release decisions.</p>
                          </section>
                        ) : null}

                        {selectedGrant.status === "DRAFT" && title.status === "RIGHTS_REVIEW" ? (
                          <p className="border-t border-line pt-3 text-xs text-muted">
                            {title.id === "f15e0a5385aaf8365f6ad730de747da0" ? "Founder Gate 1 and Gate 2 record separate internal acknowledgements only. They do not change this DRAFT grant or activate a licence." : "Direct draft approval is disabled. Legal approval requires the exact owner-accepted licence and independently verified ownership and executed-agreement evidence."}
                          </p>
                        ) : null}
                        {selectedGrant.status === "DRAFT" && canAttachDraftEvidence ? (
                          <section className="space-y-3 rounded-lg border border-line p-3" aria-label="Attach verified rights evidence">
                            <div>
                              <h4 className="text-sm font-semibold">Attach verified documents to this draft</h4>
                              <p className="text-xs text-muted">Only verified, title-linked documents owned by this Creator or Studio are eligible. Attachment records evidence; it does not approve rights.</p>
                            </div>
                            <label className="grid gap-1 text-xs">
                              Ownership chain document
                              <select className="field" value={selectedOwnershipDocument} onChange={(event) => setSelectedOwnershipDocument(event.target.value)}>
                                <option value="">Select verified ownership document</option>
                                {attachableOwnershipDocuments.map((document) => <option key={document.document_id} value={document.document_id}>{document.file_name}</option>)}
                              </select>
                            </label>
                            {button("Attach ownership evidence", () => attachDraftEvidence({ data: { grantId: selectedGrant.id, documentId: selectedOwnershipDocument, evidenceType: "OWNERSHIP_CHAIN_OF_TITLE" } }), !selectedOwnershipDocument)}
                            <label className="grid gap-1 text-xs">
                              Executed agreement document
                              <select className="field" value={selectedAgreementDocument} onChange={(event) => setSelectedAgreementDocument(event.target.value)}>
                                <option value="">Select verified agreement document</option>
                                {attachableAgreementDocuments.map((document) => <option key={document.document_id} value={document.document_id}>{document.file_name}</option>)}
                              </select>
                            </label>
                            {button("Attach executed agreement", () => attachDraftEvidence({ data: { grantId: selectedGrant.id, documentId: selectedAgreementDocument, evidenceType: "EXECUTED_DISTRIBUTION_AGREEMENT" } }), !selectedAgreementDocument)}
                          </section>
                        ) : null}
                        <div className="space-y-2 rounded-lg border border-line bg-surface p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h4 className="text-sm font-semibold">Rights review checklist</h4>
                            <span className="text-xs text-muted">Evidence-based · no automatic approval</span>
                          </div>
                          {(() => {
                            const evidence = summarizeGrantEvidence(selectedGrant.evidence, linkedDocuments);
                            const terms = evidence.commercialTerms;
                            const ownerShare = terms?.rightsOwnerSharePct;
                            const distributorShare = terms?.distributorSharePct;
                            const validSplit = ownerShare === 80 && distributorShare === 20 && terms?.exploitationModel === "TVOD";
                            const validWindow =
                              Boolean(selectedGrant.window_start) &&
                              Boolean(selectedGrant.window_end) &&
                              Number.isFinite(new Date(selectedGrant.window_start).getTime()) &&
                              Number.isFinite(new Date(selectedGrant.window_end).getTime()) &&
                              new Date(selectedGrant.window_end) > new Date(selectedGrant.window_start) &&
                              new Date(selectedGrant.window_end) > new Date();
                            const checks = [
                              ["Ownership evidence reference recorded", Boolean(evidence.ownershipReference)],
                              ["Agreement reference recorded", Boolean(evidence.agreementReference)],
                              ["NON-EXCLUSIVE terms recorded", selectedGrant.exclusivity === "NON_EXCLUSIVE"],
                              ["Rights-holder 80% / Loop 20% · TVOD", validSplit],
                              ["Territory, language and validity window recorded", selectedGrant.territories.length > 0 && selectedGrant.languages.length > 0 && validWindow],
                              ["Rights grant remains a draft until separately authorized", selectedGrant.status === "DRAFT"],
                            ] as const;
                            return (
                              <>
                                <ul className="grid gap-2 sm:grid-cols-2">
                                  {checks.map(([label, passed]) => (
                                    <li key={label} className="flex items-start gap-2 text-xs">
                                      <span aria-label={passed ? "Passed" : "Pending"} className={passed ? "text-emerald-600" : "text-amber-600"}>
                                        {passed ? "✓" : "○"}
                                      </span>
                                      <span>{label} · {passed ? "Recorded" : "Pending / not recorded"}</span>
                                    </li>
                                  ))}
                                </ul>
                                <div className="grid gap-1 border-t border-line pt-2 text-xs text-muted sm:grid-cols-2">
                                  <p>Ownership ref: {evidence.ownershipReference || "Not recorded"}</p>
                                  <p>Agreement ref: {evidence.agreementReference || "Not recorded"}</p>
                                  <p>Rights owner share: {typeof ownerShare === "number" && Number.isInteger(ownerShare) ? `${ownerShare}%` : "Not recorded"}</p>
                                  <p>Distributor share: {typeof distributorShare === "number" && Number.isInteger(distributorShare) ? `${distributorShare}%` : "Not recorded"}</p>
                                </div>
                                <p className="text-xs font-medium" role="status">
                                  {checks.every(([, passed]) => passed)
                                    ? "Recorded fields are present. Founder acknowledgements do not activate the licence or authorize Loop publication."
                                    : "PENDING — resolve missing scope details and conflicting grant records before Founder Gate 2 can be recorded."}
                                </p>
                              </>
                            );
                          })()}
                        </div>
                        {(() => {
                          const titleLicense = workflow.data?.licenses?.find(
                            (item) => item.rights_grant_id === selectedGrant.id,
                          );
                          const hasEvidence = Boolean(
                            summarizeGrantEvidence(selectedGrant.evidence).agreementReference &&
                            summarizeGrantEvidence(selectedGrant.evidence).ownershipReference
                          );
                          if (titleLicense?.status === "PENDING_OWNER_ACCEPTANCE") {
                            return <p className="text-xs text-muted">Waiting for the registered title owner to accept this exact title licence.</p>;
                          }
                          return title.id !== "f15e0a5385aaf8365f6ad730de747da0" && titleLicense?.status === "OWNER_ACCEPTED" &&
                            hasEvidence &&
                            hasPermission(actor, "title.rights_review") ? (
                              <div className="flex flex-wrap gap-2 border-t border-line pt-3">
                                {button(
                                  "Approve owner-accepted title licence",
                                  () => approveBridgeDigitalLicense({
                                    data: { licenseId: titleLicense.id, note },
                                  }),
                                  note.trim().length < 8,
                                )}
                              </div>
                            ) : null;
                        })()}
                        {null /* Generic grant approval is intentionally disabled; use evidence-verified title licence approval. */}
                      </article>
                    ) : null}
                  </section>
                );
              })}
              {!grants.length ? <p>No license draft recorded.</p> : null}
            </div>
          ) : null}
          {stage === "Distribution" ? (
            <div className="space-y-3">
              {publication.isError ? (
                <p role="alert">Publication unavailable: {publication.error.message}</p>
              ) : publication.isPending ? (
                <p>Loading publication…</p>
              ) : (
                <p>
                  Loop authorization: {pub?.authorizationStatus ?? "Not authorized"}.{" "}
                  {pub &&
                  publicationIsActive(pub.authorizationStatus, pub.windowStart, pub.windowEnd)
                    ? "Active window"
                    : "No active distribution window"}
                </p>
              )}
              <p>
                Publish copies the approved title metadata, artwork and media reference into the
                shared Loop catalog. Catalog publication alone does not prove consumer playback.
              </p>
              {valid && hasPermission(actor, "loop.publish")
                ? button("Publish approved license to Loop", () =>
                    authorizeLoopPublication({
                      data: {
                        bridgeTitleId: title.id,
                        destination: "CRAYONS_LOOP",
                        territories: valid.territories,
                        languages: valid.languages,
                        exploitationModels: ["TVOD"],
                        accessTier: "TVOD",
                        windowStart: valid.window_start,
                        windowEnd: valid.window_end,
                        commercialTerms: summarizeGrantEvidence(valid.evidence).commercialTerms,
                      },
                    }),
                  )
                : null}
              {!valid ? <p>Blocked: approved, unexpired Loop license required.</p> : null}
              {pub && hasPermission(actor, "loop.revoke") ? (
                <div className="flex gap-2">
                  {button("Suspend", () =>
                    suspendLoopPublication({
                      data: { bridgeTitleId: title.id, reason: note || "Operator suspension" },
                    }),
                  )}
                  {button("Revoke", () =>
                    revokeLoopPublication({ data: { bridgeTitleId: title.id } }),
                  )}
                </div>
              ) : null}
              {pub ? (
                <a
                  className="text-accent underline"
                  href={`https://crayonsloop.in/title/${title.slug}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Inspect consumer title
                </a>
              ) : null}
            </div>
          ) : null}
          {stage === "Revenue" ? (
            <div className="space-y-3">
              {!canFinance ? (
                <p>Revenue access requires title ownership or finance permission.</p>
              ) : revenue.isPending ? (
                <p>Loading canonical receipts…</p>
              ) : revenue.isError ? (
                <p role="alert">Revenue unavailable: {revenue.error.message}</p>
              ) : (
                <>
                  <p>
                    Captured rental receipts: {revenue.data?.receipts.length ?? 0}. Settlement
                    requires reconciliation of refunds, fees, tax and agreed terms; no payout is
                    implied.
                  </p>
                  <button
                    type="button"
                    className="rounded-lg border border-line p-2"
                    onClick={downloadStatement}
                  >
                    Export receipt statement CSV
                  </button>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[600px] text-left text-sm">
                      <thead>
                        <tr>
                          <th>Payment</th>
                          <th>Date</th>
                          <th>Captured amount</th>
                          <th>Rights holder gross share · reconciliation pending</th>
                          <th>Loop gross share · reconciliation pending</th>
                        </tr>
                      </thead>
                      <tbody>
                        {revenue.data?.receipts.map((r) => (
                          <tr key={r.paymentId}>
                            <td>{r.paymentId}</td>
                            <td>{r.purchasedAt}</td>
                            <td>
                              {r.amountPaise === null
                                ? "Amount evidence unavailable"
                                : `₹${(r.amountPaise / 100).toFixed(2)}`}
                            </td>
                            <td>
                              {r.grossProducerSharePaise === null
                                ? "Amount/agreement evidence missing"
                                : `₹${(r.grossProducerSharePaise / 100).toFixed(2)}`}
                            </td>
                            <td>
                              {r.grossLoopCommissionPaise === null
                                ? "Amount/agreement evidence missing"
                                : `₹${(r.grossLoopCommissionPaise / 100).toFixed(2)}`}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {hasPermission(actor, "finance.record_settlement") ? (
                    <form
                      className="grid gap-3 sm:grid-cols-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        action.mutate(() =>
                          recordSettlementEvidence({
                            data: {
                              titleId: title.id,
                              reference: settlementRef,
                              invoiceReference: invoiceRef,
                              statementReference: statementRef,
                              amountPaise: Math.round(Number(settlementAmount) * 100),
                            },
                          }),
                        );
                      }}
                    >
                      <p className="sm:col-span-2">
                        Record externally executed settlement evidence. These references remain
                        unverified; recording them does not send money or certify a payout.
                      </p>
                      {input("External transfer reference", settlementRef, setSettlementRef)}
                      {input("Invoice reference", invoiceRef, setInvoiceRef)}
                      {input("Reconciled statement reference", statementRef, setStatementRef)}
                      {input(
                        "External settlement amount INR",
                        settlementAmount,
                        setSettlementAmount,
                        "number",
                      )}
                      <button
                        className="rounded-lg border border-line p-2"
                        disabled={action.isPending}
                      >
                        Record evidence
                      </button>
                    </form>
                  ) : null}
                  {revenue.data?.settlementEvidence.map((s) => (
                    <article className="rounded-lg border border-line p-3 text-sm" key={s.id}>
                      <p>External evidence · Unverified · {s.recordedAt}</p>
                      <p>
                        Transfer: {s.details.reference} · ₹
                        {(s.details.amountPaise / 100).toFixed(2)}
                      </p>
                      <p>Invoice: {s.details.invoiceReference}</p>
                      <p>Statement: {s.details.statementReference}</p>
                    </article>
                  ))}
                  {!revenue.data?.receipts.length ? (
                    <p>
                      No matching captured receipts. This is not proof of payment-system failure.
                    </p>
                  ) : null}
                </>
              )}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
