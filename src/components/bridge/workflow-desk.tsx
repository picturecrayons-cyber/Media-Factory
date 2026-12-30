import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getTitleWorkflow,
  getTitleRevenue,
  recordSettlementEvidence,
  reviewTitleWorkflow,
} from "@/lib/bridge/workflow";
import { approveBridgeDigitalLicense, attachDraftEvidence, recordBridgeLegalEvidenceReview } from "@/lib/bridge/title-licensing";
import { setBuyerPublicationGate } from "@/lib/bridge/admin-workstations";
import { advanceTitle } from "@/lib/bridge/titles";
import {
  authorizeLoopPublication,
  getLoopPublication,
  getTitlePublishGates,
  revokeLoopPublication,
  suspendLoopPublication,
} from "@/lib/bridge/loop-publication";
import { hasPermission, canOperateOnTitle } from "@/lib/bridge/rbac";
import { publicationIsActive } from "@/lib/bridge/workflow-policy";
import type { BridgeActor } from "@/lib/bridge/session";
import type { BridgeTitle } from "@/lib/bridge/types";
import { AgreementDesk } from "./agreement-desk";
import { OwnerReminderModule } from "./owner-reminder";
import { StatusBadge, hierarchy } from "./ia-clarity";
import { plainStatusLabel } from "@/lib/bridge/ia-clarity";
import { evidenceText } from "@/lib/bridge/evidence-text";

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
  // Stored as JSON: any of these can arrive as an object (e.g. scope is a
  // publication-scope object). Always render through evidenceText().
  agreementReference?: unknown;
  ownershipReference?: unknown;
  declarationReference?: unknown;
  verificationStatus?: unknown;
  type?: unknown;
  scope?: unknown;
  note?: unknown;
  source?: unknown;
  declarant?: unknown;
  recorded_at?: unknown;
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
  const agreement = entries.find((entry) => evidenceText(entry.agreementReference));
  const ownership = entries.find((entry) => evidenceText(entry.ownershipReference));
  const declaration = entries.find((entry) => evidenceText(entry.declarationReference));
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
    agreementReference: evidenceText(agreement?.agreementReference) || agreementDocument?.document_id || "",
    ownershipReference: evidenceText(ownership?.ownershipReference) || ownershipDocument?.document_id || "",
    declarationReference: evidenceText(declaration?.declarationReference),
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

export const WORKFLOW_STAGES = ["Prepare", "Business", "Distribution", "Revenue"] as const;
export type WorkflowStage = (typeof WORKFLOW_STAGES)[number];
const stages = WORKFLOW_STAGES;
export type TitleGateSummary = {
  qcCurrent: boolean;
  legalApproved: boolean;
  validGrant: boolean;
  licenceAccepted: boolean;
  licenceProposed: boolean;
  published: boolean;
  ottReady: boolean;
  packagingComplete: boolean;
  curationApproved: boolean;
  deliveryReady: boolean;
};
export function WorkflowDesk({ title, actor, stage: controlledStage, onStageChange, gates }: {
  title: BridgeTitle;
  actor: BridgeActor;
  stage?: WorkflowStage;
  onStageChange?: (stage: WorkflowStage) => void;
  gates?: TitleGateSummary;
}) {
  const [internalStage, setInternalStage] = useState<WorkflowStage>("Prepare");
  const stage = controlledStage ?? internalStage;
  const setStage = (next: WorkflowStage) => {
    setInternalStage(next);
    onStageChange?.(next);
  };
  const [settlementRef, setSettlementRef] = useState("");
  const [invoiceRef, setInvoiceRef] = useState("");
  const [statementRef, setStatementRef] = useState("");
  const [settlementAmount, setSettlementAmount] = useState("");
  const [note, setNote] = useState("Reviewed the owner-supplied executed agreement and chain-of-title documents for this title.");
  const [legalConfirmation, setLegalConfirmation] = useState(false);
  // Confirmation is per-title: never carry a checked box across titles when
  // navigating client-side between title records.
  useEffect(() => {
    setLegalConfirmation(false);
    setCertConfirm(false);
  }, [title.id]);
  const [error, setError] = useState("");
  const [legalEvidenceConfirm, setLegalEvidenceConfirm] = useState(false);
  const [certConfirm, setCertConfirm] = useState(false);
  const [certNote, setCertNote] = useState(
    "Checked master, poster, metadata and delivery package for Loop release.",
  );
  const qc = useQueryClient();
  const workflow = useQuery({
    queryKey: ["title-workflow", title.id],
    queryFn: () => getTitleWorkflow({ data: { titleId: title.id } }),
    enabled: Boolean(actor.internalRole) || actor.accountType !== "buyer",
  });
  // getLoopPublication requires title.read_catalog (internal/buyer only);
  // enabling it for owners deterministically rendered raw "Forbidden".
  const publication = useQuery({
    queryKey: ["loop-pub", title.id],
    queryFn: () => getLoopPublication({ data: { bridgeTitleId: title.id } }),
    enabled: Boolean(actor.internalRole),
  });
  const publishGates = useQuery({
    queryKey: ["title-publish-gates", title.id],
    queryFn: () => getTitlePublishGates({ data: { titleId: title.id } }),
    enabled: Boolean(actor.internalRole) && stage === "Distribution",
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
        qc.invalidateQueries({ queryKey: ["bridge-title", title.id] }),
        qc.invalidateQueries({ queryKey: ["loop-pub", title.id] }),
        qc.invalidateQueries({ queryKey: ["title-publish-gates", title.id] }),
        qc.invalidateQueries({ queryKey: ["title-gate-summary", title.id] }),
        qc.invalidateQueries({ queryKey: ["bridge-titles"] }),
        qc.invalidateQueries({ queryKey: ["loop-publication-readiness"] }),
        qc.invalidateQueries({ queryKey: ["bridge-audit"] }),
        qc.invalidateQueries({ queryKey: ["title-revenue", title.id] }),
      ]);
    },
    onError: async (e) => {
      setError(e instanceof Error ? e.message : "Action failed");
      // Combined certify+publish: gates may have saved before publish
      // failed — refresh so saved gates show done, retry is publish-only.
      await qc.invalidateQueries({ queryKey: ["title-publish-gates", title.id] });
    },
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
  const valid = grants.find(
    (g) =>
      g.status === "VALID" &&
      g.territories?.includes("WORLDWIDE") &&
      (!title.language || g.languages?.includes(title.language)) &&
      new Date(g.window_start) <= new Date() &&
      new Date(g.window_end) > new Date(),
  );
  const pub = publication.data?.publication;
  // Business is ONE step at a time (Abijith 2026-12-19: "ellam koode otta
  // page il irikkunna kondu confused aakunnu"). Until the owner signs /
  // accepts, only the agreement step shows. Owner documents, legal review,
  // grant records and evidence appear only after signature.
  const agreementSigned = Boolean(
    gates?.licenceAccepted ||
    valid ||
    workflow.data?.licenses?.some((item) =>
      ["OWNER_ACCEPTED", "APPROVED", "AUTHORIZED"].includes(item.status),
    ) ||
    // Externally signed agreement: an existing grant backed by a recorded
    // agreement reference still needs legal review even without a digital
    // title licence, so do not hide that section.
    (!gates?.licenceProposed &&
      grants.some(
        (grant) => summarizeGrantEvidence(grant.evidence, linkedDocuments).agreementReference,
      )),
  );
  // One primary Approve (Abijith 2026-12-19): owner signed -> Super Admin
  // ticks once -> Approve. Backend attaches the signed agreement +
  // chain-of-title evidence automatically; grant records/checklists are
  // collapsed below, not separate steps.
  const ownerAcceptedLicense = workflow.data?.licenses?.find(
    (item) => item.status === "OWNER_ACCEPTED",
  );
  const legalDone = Boolean(valid); // current valid grant only — a historical approval must not hide a replacement review
  const showPrimaryApprove = Boolean(
    ownerAcceptedLicense && !valid && actor.internalRole === "super_admin",
  );
  // Chain/legal cleanup (Abijith 2026-12-20): Approve must not be offered
  // only to fail on a missing chain-of-title document. Until a verified
  // chain document is linked, the ONE next step is asking the owner for
  // it (reminder module below); the Approve form appears only when the
  // genuine document exists. Duplicate/orphan draft grants from older
  // proposal+signing flows are hidden — only the licence's own grant (or
  // the VALID grant) is the canonical record.
  const chainDocumentPresent = linkedDocuments.some(
    (d) => d.evidence_type === "OWNERSHIP_CHAIN_OF_TITLE" && d.status === "VERIFIED" && !d.revoked_at,
  );
  const chainMissingForApprove = Boolean(showPrimaryApprove && !chainDocumentPresent);
  const canonicalGrantId = ownerAcceptedLicense?.rights_grant_id ?? valid?.id ?? null;
  const visibleGrants = canonicalGrantId
    ? grants.filter((g) => g.id === canonicalGrantId)
    : grants;
  const hiddenDuplicateGrants = grants.length - visibleGrants.length;
  const visibleAgreementEntries = Object.entries(grantsByAgreement)
    .map(([reference, agreementGrants]) => [
      reference,
      canonicalGrantId ? agreementGrants.filter((g) => g.id === canonicalGrantId) : agreementGrants,
    ] as const)
    .filter(([, agreementGrants]) => agreementGrants.length > 0);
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
  const primaryButton = (label: string, run: () => Promise<unknown>, disabled = false) => (
    <button
      type="button"
      className="rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-accent-fg disabled:opacity-50"
      disabled={action.isPending || disabled}
      onClick={() => action.mutate(run)}
    >
      {action.isPending ? "Working…" : label}
    </button>
  );
  // One button for all 4 release gates (Abijith 2026-12-19: "aa 4 buttons
  // um otta single button aakkiyaa"). Pending gates certify in order with
  // the same note + tick; each gate still gets its own audit record.
  // When a VALID grant is ready, the same click continues to Publish —
  // the label says so explicitly, publish stays a human decision.
  const pendingGates = (
    [
      ["OTT", publishGates.data?.certifications.ott === "READY"],
      ["PACKAGING", publishGates.data?.certifications.packaging === "COMPLETE"],
      ["CURATION", publishGates.data?.certifications.curation === "APPROVED"],
      ["DELIVERY", publishGates.data?.certifications.delivery === "READY"],
    ] as const
  ).filter(([, done]) => !done).map(([gate]) => gate);
  const publishToLoop = async () => {
    if (!valid) throw new Error("Approved, unexpired Loop licence required before publish.");
    return authorizeLoopPublication({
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
    });
  };
  const certifyAllGates = async (thenPublish: boolean) => {
    for (const gate of pendingGates) {
      await setBuyerPublicationGate({
        data: { titleId: title.id, gate, decision: "PASS", notes: certNote.trim() },
      });
    }
    if (thenPublish) await publishToLoop();
  };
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
    <section className="space-y-3 rounded-2xl border border-line bg-surface p-4">
      {actor.internalRoleAssignmentInvalid ? (
        <p role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
          Your account access needs a correction by the Bridge team, so some sections are
          hidden for now. Please contact Bridge — there is nothing you need to change here.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-display text-base font-semibold">{actor.internalRole ? "Title operations" : "Your film"}</h2>
      <nav className="flex flex-wrap gap-1.5" aria-label="Operational workflow">
        {stages.map((s) => (
          <button
            type="button"
            key={s}
            aria-pressed={stage === s}
            className={`min-h-11 rounded-full border px-4 py-2 text-sm ${stage === s ? "border-accent bg-accent-soft/50 font-semibold text-fg" : "border-line text-muted hover:text-fg"}`}
            onClick={() => setStage(s)}
          >
            {actor.internalRole ? s : s === "Prepare" ? "Upload" : s === "Business" ? "Agreement" : s === "Distribution" ? "Status" : "Revenue"}
          </button>
        ))}
      </nav>
      </div>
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
                {!actor.internalRole
                  ? title.status === "PREPARING" || title.status === "UPLOADING" || title.status === "DRAFT"
                    ? "Upload the main film and posters below. Bridge will tell you the next step."
                    : "Your film is with Bridge for review. We will notify you if anything is needed from you."
                  : title.status === "QC_REVIEW" && !hasPermission(actor, "title.qc_review")
                    ? "Submitted successfully. Your title is now in the Bridge QC queue. No further Studio action is needed unless QC requests changes."
                    : title.status === "PREPARING" || title.status === "UPLOADING" || title.status === "DRAFT"
                      ? "Step 1: upload the main film. Step 2: keep the posters. Step 3: submit for QC. QC is not reviewed yet."
                      : `Status: ${plainStatusLabel(title.status)}. QC: ${workflow.data?.qc?.status ? plainStatusLabel(workflow.data.qc.status) : "Not reviewed yet"}.`}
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
                  {button("Approve QC as QC Reviewer", () =>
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
              {workflow.data?.qc?.reviewer_findings.length ? (
                <details className="group" open={workflow.data.qc.status !== "PASSED"}>
                  <summary className="cursor-pointer list-none text-xs font-medium text-muted underline-offset-4 hover:text-fg hover:underline [&::-webkit-details-marker]:hidden">
                    {workflow.data.qc.status === "PASSED" ? "✓" : "✕"} {workflow.data.qc.reviewer_findings.length} {workflow.data.qc.status === "PASSED" ? "completed" : "open"} QC note{workflow.data.qc.reviewer_findings.length === 1 ? "" : "s"} — <span className="group-open:hidden">show</span><span className="hidden group-open:inline">hide</span>
                  </summary>
                  <div className="mt-1.5 space-y-1 opacity-80">
                    {workflow.data.qc.reviewer_findings.map((f, i) => (
                      <p key={i} className="text-sm">{f.note}</p>
                    ))}
                  </div>
                </details>
              ) : null}
            </div>
          ) : null}
          {stage === "Business" ? (
            <div className="space-y-4">
              <section className="space-y-3 rounded-xl border-2 border-accent p-4" aria-labelledby="next-agreement">
                <div>
                  <h3 id="next-agreement" className="text-lg font-semibold">Next: agreement</h3>
                  {actor.internalRole ? (
                    <p className="text-sm text-muted">
                      Owner: {workflow.data?.owner?.organization_name || workflow.data?.owner?.display_name || "owner account"}.
                      1 details check, 2 confirmations tick, 3 Send to owner. Owner sign cheythaal
                      legal approval. Reference type cheyyanda — backend auto-generate cheyyum.
                    </p>
                  ) : (
                    <p className="text-sm text-muted">
                      Review and sign your agreement here when Bridge sends it. We will notify
                      you when it is ready — nothing else is needed from you right now.
                    </p>
                  )}
                </div>
                <AgreementDesk key={title.id} title={title} actor={actor}
                  prefillOwnerName={workflow.data?.owner?.organization_name || workflow.data?.owner?.display_name || ""}
                  prefillOwnerOptions={[workflow.data?.owner?.organization_name ?? "", workflow.data?.owner?.display_name ?? ""]}
                  prefillChainNote={latestGrantEvidence.ownershipDocument ? `Verified chain-of-title document on file: ${latestGrantEvidence.ownershipDocument.file_name}` : ""} />
              </section>
              {agreementSigned ? (
                <>
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted">After signature · legal review</span>
                    <StatusBadge status={legalDone ? "APPROVED" : "PENDING"} label={legalDone ? "Legal approved" : "Legal approval pending"} />
                    <span className="text-xs text-muted">Next: {legalDone ? "Super Admin — Publish to Loop in Distribution" : "Super Admin — legal approve below"}</span>
                  </p>
              {chainMissingForApprove ? (
                <section className="space-y-3 rounded-xl border-2 border-accent p-4">
                  <div>
                    <h3 className="text-lg font-semibold">Chain-of-title document needed</h3>
                    <p className="text-sm text-muted">
                      Owner signed the agreement ✓. Legal approval needs the
                      chain-of-title document (proof the owner holds the rights) —
                      it is not on file yet, so Approve is hidden instead of
                      failing. Ask the owner for it in one click; when it arrives,
                      Approve appears here and works in one click.
                    </p>
                  </div>
                  <OwnerReminderModule titleId={title.id} />
                </section>
              ) : showPrimaryApprove && ownerAcceptedLicense ? (
                <section className="space-y-3 rounded-xl border-2 border-accent p-4">
                  <div>
                    <h3 className="text-lg font-semibold">Legal approve</h3>
                    <p className="text-sm text-muted">
                      Owner signed. Confirm that the independent Legal Reviewer has accepted both the executed agreement and chain-of-title evidence. Approve records the separate Super Admin final authorization.
                    </p>
                  </div>
                  {input("Legal review note", note, setNote)}
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={legalConfirmation}
                      onChange={(event) => setLegalConfirmation(event.target.checked)}
                      className="mt-1"
                    />
                    <span>
                      I confirm the latest independent Legal assessments are accepted for the executed agreement and chain of title. This is Super Admin final authorization, not a Legal evidence review.
                    </span>
                  </label>
                  <button
                    type="button"
                    className={`${hierarchy.primary} w-full sm:w-auto`}
                    disabled={action.isPending || note.trim().length < 8 || !legalConfirmation}
                    onClick={() =>
                      action.mutate(() =>
                        approveBridgeDigitalLicense({
                          data: { licenseId: ownerAcceptedLicense.id, note, legalConfirmation: true },
                        }),
                      )
                    }
                  >
                    Approve
                  </button>
                  {note.trim().length < 8 || !legalConfirmation ? (
                    <p className="text-xs text-muted">
                      Still needed: {note.trim().length < 8 ? "legal review note" : ""}
                      {note.trim().length < 8 && !legalConfirmation ? " · " : ""}
                      {!legalConfirmation ? "tick the confirmation" : ""}
                    </p>
                  ) : null}
                </section>
              ) : null}
              {!valid && !showPrimaryApprove && hasPermission(actor, "title.license") ? (
                <OwnerReminderModule titleId={title.id} />
              ) : null}
              {(actor.internalRole === "legal_reviewer" || actor.internalRole === "super_admin") && !showPrimaryApprove && !legalDone ? (
                <>
                  {input("Legal review note", note, setNote)}
                  <p className="text-xs text-muted" aria-live="polite">
                    {note.trim().length < 8
                      ? `Enter at least 8 characters (${note.trim().length}/8).`
                      : "Review note meets the minimum length."}
                  </p>
                  {actor.internalRole === "super_admin" ? (
                    <label className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={legalConfirmation}
                        onChange={(event) => setLegalConfirmation(event.target.checked)}
                        className="mt-1"
                      />
                      <span>
                        I confirm the latest independent Legal assessments are accepted for the
                        executed agreement and chain of title. This is Super Admin final authorization.
                      </span>
                    </label>
                  ) : null}
                  {actor.internalRole === "legal_reviewer" ? (
                    <label className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={legalEvidenceConfirm}
                        onChange={(e) => setLegalEvidenceConfirm(e.target.checked)}
                        className="mt-1"
                      />
                      <span>I have inspected the actual document and confirm this legal evidence decision.</span>
                    </label>
                  ) : null}
                </>
              ) : !actor.internalRole ? (
                <section className="space-y-2 rounded-xl border border-line p-4">
                  <h3 className="font-semibold">Documents Bridge needs from you</h3>
                  <ul className="list-disc space-y-1 pl-5 text-sm">
                    <li>Executed agreement — your signed distribution/licence agreement for this film (PDF/photo). No agreement yet? Sign the agreement draft Bridge sends you.</li>
                    <li>Ownership / chain-of-title — document proving you hold the rights (producer agreement, assignment, or rights transfer).</li>
                  </ul>
                  <p className="text-xs text-muted">Sign the agreement draft Bridge sends you here, and share the chain-of-title document with Bridge for your document vault. References are created automatically — you do not type any reference numbers. Bridge needs these documents before your film can move forward.</p>
                </section>
              ) : null}
              {!hasPermission(actor, "title.rights_review") && !actor.internalRole ? (
                <p className="text-sm text-muted">
                  {gates?.licenceProposed
                    ? "A licence proposal is waiting for your acceptance below."
                    : gates?.licenceAccepted
                      ? "Your acceptance is recorded. Bridge is handling the next step — we will notify you."
                      : "No licence proposal yet — waiting on Bridge. Bridge will send the Loop licence proposal and notify you when it arrives; there is nothing for you to accept yet."}
                </p>
              ) : null}
              {actor.internalRole || hasPermission(actor, "title.rights_review") ? (
                <details className="space-y-3 rounded-xl border border-line p-4">
                  <summary className="cursor-pointer font-semibold">
                    Grant records &amp; evidence — only if needed (tap to open)
                  </summary>
                  {hiddenDuplicateGrants > 0 ? (
                    <p className="text-xs text-muted">
                      {hiddenDuplicateGrants} older duplicate draft record{hiddenDuplicateGrants === 1 ? "" : "s"} hidden —
                      only the current licence grant is shown. Nothing to click there.
                    </p>
                  ) : null}
                  {visibleAgreementEntries.map(([reference, agreementGrants]) => {
                const selectedId = selectedGrantByAgreement[reference] ?? agreementGrants[0]?.id ?? "";
                const selectedGrant = agreementGrants.find((grant) => grant.id === selectedId) ?? agreementGrants[0];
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
                        {selectedGrant.status === "DRAFT" && canOperateOnTitle(actor, title, "title.update_own", "title.license") ? (
                          <div className="space-y-2 rounded-lg border border-line p-3">
                            <h4 className="text-sm font-semibold">Update this existing DRAFT with verified evidence</h4>
                            <p className="text-xs text-muted">This attaches an already verified, title-linked document to grant {selectedGrant.id}. It does not create another licence, set dates, add commercial terms, accept the grant or approve rights.</p>
                            {linkedDocuments.filter((document) => document.status === "VERIFIED" && !document.revoked_at).length ? (
                              linkedDocuments.filter((document) => document.status === "VERIFIED" && !document.revoked_at).map((document) => {
                                const evidenceType = document.evidence_type === "OWNERSHIP_CHAIN_OF_TITLE"
                                  ? "OWNERSHIP_CHAIN_OF_TITLE"
                                  : ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.evidence_type)
                                    ? "EXECUTED_DISTRIBUTION_AGREEMENT"
                                    : null;
                                const alreadyAttached = selectedGrant.evidence?.some((entry: GrantEvidenceRecord & { documentId?: string }) => entry.documentId === document.document_id);
                                return evidenceType ? (
                                  <div key={document.document_id} className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2 text-xs">
                                    <div className="min-w-0">
                                      <p className="font-medium">{document.file_name}</p>
                                      <p className="break-all text-muted">{document.evidence_type} · {document.document_id}</p>
                                      <p className="text-muted">Document: VERIFIED · Legal review: {document.legal_review_decision ?? "PENDING"}</p>
                                    </div>
                                    <button
                                      type="button"
                                      disabled={action.isPending || Boolean(alreadyAttached)}
                                      className="rounded-lg border border-line px-3 py-2 disabled:opacity-50"
                                      onClick={() => action.mutate(() => attachDraftEvidence({ data: {
                                        grantId: selectedGrant.id,
                                        documentId: document.document_id,
                                        evidenceType,
                                      }}))}
                                    >
                                      {alreadyAttached ? "Attached to this draft" : "Attach to existing draft"}
                                    </button>
                                  </div>
                                ) : null;
                              })
                            ) : <p className="text-xs text-muted">No verified, title-linked ownership or executed-agreement documents are available yet.</p>}
                          </div>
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
                            const validSplit = Number.isInteger(ownerShare) && Number.isInteger(distributorShare) &&
                              Number(ownerShare) >= 1 && Number(distributorShare) >= 1 &&
                              Number(ownerShare) + Number(distributorShare) === 100 &&
                              terms?.exploitationModel === "TVOD";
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
                              [`Rights-holder ${ownerShare ?? "?"}% / Loop ${distributorShare ?? "?"}% · TVOD`, validSplit],
                              ["Territory, language and validity window recorded", selectedGrant.territories.length > 0 && selectedGrant.languages.length > 0 && validWindow],
                              ["Super Admin legal approval recorded", selectedGrant.status === "VALID"],
                            ] as const;
                            return (
                              <>
                                <ul className="grid gap-2 sm:grid-cols-2">
                                  {checks.map(([label, passed]) => (
                                    <li key={label} className="flex items-start gap-2 text-xs">
                                      <span aria-label={passed ? "Passed" : "Pending"} className={passed ? "bridge-verified-tick" : "text-amber-600"}>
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
                                    ? "All required fields are recorded. Documentary verification and Legal approval remain separate gates."
                                    : "PENDING — do not mark READY until every required item is verified and the verified Super Admin approves."}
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
                          // One legal approve path only: the primary card above
                          // (or the chain-of-title request when that document
                          // is missing). No second Approve button in records.
                          void hasEvidence;
                          return titleLicense?.status === "OWNER_ACCEPTED" ? (
                            <p className="text-xs text-muted">
                              {chainMissingForApprove
                                ? "Waiting on the chain-of-title document from the owner — see the request above."
                                : "Use the Legal approve card above — one click, evidence attaches automatically."}
                            </p>
                          ) : null;
                        })()}
                        {selectedGrant.status === "DRAFT" &&
                        title.status === "RIGHTS_REVIEW" &&
                        !workflow.data?.licenses?.some((item) => item.rights_grant_id === selectedGrant.id) &&
                        actor.internalRole === "super_admin" ? (
                          <div className="flex flex-wrap gap-2 border-t border-line pt-3">
                            {button(
                              "Final authorization as Super Admin",
                              () =>
                                reviewTitleWorkflow({
                                  data: {
                                    titleId: title.id,
                                    stage: "LEGAL",
                                    decision: "APPROVE",
                                    note,
                                    grantId: selectedGrant.id,
                                    legalConfirmation,
                                  },
                                }),
                              note.trim().length < 8 || !legalConfirmation,
                            )}
                          </div>
                        ) : null}
                      </article>
                    ) : null}
                  </section>
                );
                  })}
                </details>
              ) : null}
              {!grants.length && actor.internalRole ? (
                <p className="text-sm text-muted">
                  No signed agreement yet. Send the agreement above — owner sign cheythaal
                  licence record ivide varum.
                </p>
              ) : null}
              {actor.internalRole === "super_admin" || hasPermission(actor, "title.rights_review") ? (
                <details className="space-y-3 rounded-xl border border-line p-4">
                  <summary className="cursor-pointer font-semibold">Evidence &amp; records — only if needed (tap to open)</summary>
                  {actor.internalRole === "legal_reviewer" ? (
                    <label className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={legalEvidenceConfirm}
                        onChange={(e) => setLegalEvidenceConfirm(e.target.checked)}
                        className="mt-1"
                      />
                      <span>I have inspected the actual document and confirm this legal evidence decision.</span>
                    </label>
                  ) : null}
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
                          <span className={`text-xs font-medium ${present ? "text-brand-blue" : "text-amber-600"}`}>{!present ? "Pending" : label === "QC reviewer status" && value === "PASSED" || label === "Legal reviewer status" && value === "APPROVED" ? "Verified" : "Recorded · not verified"}</span>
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
                          {document.status === "VERIFIED" && !document.revoked_at &&
                          document.legal_review_decision !== "ACCEPTED_AS_EVIDENCE" &&
                          actor.internalRole === "legal_reviewer" ? (
                            <div className="mt-2 flex flex-wrap gap-2">
                              {button(
                                "Accept as legal evidence",
                                () => recordBridgeLegalEvidenceReview({
                                  data: {
                                    titleId: title.id,
                                    documentId: document.document_id,
                                    decision: "ACCEPTED_AS_EVIDENCE",
                                    reason: note.trim(),
                                    reviewedConfirmation: true,
                                  },
                                }),
                                note.trim().length < 8 || !legalEvidenceConfirm,
                              )}
                              <span className="text-xs text-muted">
                                Requires the legal review note (min 8 characters) and the inspection confirmation below.
                              </span>
                            </div>
                          ) : null}
                        </article>
                      ))}
                    </div>
                  ) : null}
                  {latestGrantEvidence.entries.length ? (
                    <div className="space-y-2 rounded-lg border border-line p-3">
                      <h4 className="text-sm font-semibold">Saved evidence history</h4>
                      {latestGrantEvidence.entries.map((entry, index) => (
                        <article key={`${latestGrant?.id ?? "grant"}-${index}`} className="border-t border-line pt-2 text-xs">
                          <p className="font-medium">{evidenceText(entry.type) || "Evidence record"} · {evidenceText(entry.verificationStatus) || "Verification status not recorded"}</p>
                          {evidenceText(entry.scope) ? <p className="mt-1">{evidenceText(entry.scope)}</p> : null}
                          {evidenceText(entry.declarationReference) ? <p className="mt-1 break-all">Declaration reference: {evidenceText(entry.declarationReference)}</p> : null}
                          {evidenceText(entry.note) ? <p className="mt-1">{evidenceText(entry.note)}</p> : null}
                          {evidenceText(entry.source) ? <p className="mt-1 text-muted">Source: {evidenceText(entry.source)}</p> : null}
                        </article>
                      ))}
                    </div>
                  ) : null}
                  <p className="text-xs text-muted">“Recorded” means a value exists in the source record; it does not certify the underlying document. Owner declarations are not substitutes for executed agreements or chain-of-title documents. Owner acceptance, independent legal approval and Loop publication remain separate gates.</p>
                </details>
              ) : null}


                </>
              ) : (
                <p className="rounded-xl border border-line p-4 text-sm text-muted" role="status">
                  {actor.internalRole
                    ? "Next movement: owner sign cheyyanam. Sign kazhinjaal legal review-um evidence-um ivide varum — ippol vere onnum cheyyanda."
                    : "Next movement: review and sign the agreement above. Bridge handles legal review after that — nothing else is needed from you now."}
                </p>
              )}
            </div>
          ) : null}
          {stage === "Distribution" ? (
            <div className="space-y-4">
              {!actor.internalRole ? (
                <div className="space-y-2">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    <StatusBadge status={gates?.published ? "PUBLISHED" : gates?.licenceAccepted ? "ACCEPTED" : gates?.licenceProposed ? "PENDING_OWNER_ACCEPTANCE" : "PENDING"} />
                    {gates?.published
                      ? "Published on Loop."
                      : "Not published on Loop yet."}
                  </p>
                  <p className="text-sm text-muted">
                    {gates?.published
                      ? "Your film is live in the Loop catalogue."
                      : gates?.licenceProposed
                        ? "Next action is yours: review and accept it under Agreement. Bridge handles the rest — you will be notified here."
                        : gates?.licenceAccepted
                          ? "Your acceptance is recorded. Bridge is handling the remaining steps — you will be notified here."
                          : "Waiting on Bridge to send your agreement. There is nothing for you to accept yet — you will be notified here when it arrives."}
                  </p>
                  <p className="text-xs text-muted">
                    Bridge will notify you at each step. If anything is needed from you, it will
                    appear here and in your notifications.
                  </p>
                </div>
              ) : (
                <>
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
                  <p className="text-sm text-muted">
                    Publish copies the approved title metadata, artwork and media reference into the
                    shared Loop catalog. Catalog publication alone does not prove consumer playback.
                  </p>
                  <section className="space-y-3 rounded-xl border border-line p-4" aria-labelledby="publish-gates">
                    <h3 id="publish-gates" className="font-semibold">Publish gates — next action for each</h3>
                    {publishGates.isPending ? (
                      <p className="text-sm text-muted">Loading publish gates…</p>
                    ) : publishGates.isError ? (
                      <p role="alert" className="text-sm">Publish gates unavailable: {publishGates.error.message}</p>
                    ) : (
                      <ul className="space-y-2 text-sm">
                        {publishGates.data?.checklist.map((item) => (
                          <li key={item.key} className="flex items-start gap-2">
                            <span aria-hidden="true" className={item.done ? "bridge-verified-tick" : undefined}>{item.done ? "✓" : "○"}</span>
                            <span className={item.done ? "text-muted" : ""}>
                              {item.label}
                              {!item.done ? (
                                <span className="block text-xs text-muted">
                                  {item.actor === "owner" ? "Owner action: " : "Bridge action: "}
                                  {item.nextAction}
                                </span>
                              ) : null}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {hasPermission(actor, "title.approve") ? (
                      <div className="space-y-3 border-t border-line pt-3">
                        <h4 className="text-sm font-semibold">Release gates</h4>
                        {pendingGates.length === 0 ? (
                          <p className="text-sm text-muted">
                            ✓ All 4 gates certified — OTT, packaging, curation, delivery.
                          </p>
                        ) : (
                          <>
                            <p className="text-xs text-muted">
                              One click certifies the remaining {pendingGates.length} gate
                              {pendingGates.length === 1 ? "" : "s"} (OTT · packaging · curation ·
                              delivery). Certify only after the actual check is done — each gate is
                              recorded with your account, note and timestamp.
                            </p>
                            {input("Certification note", certNote, setCertNote)}
                            <label className="flex items-start gap-2 text-sm">
                              <input
                                type="checkbox"
                                checked={certConfirm}
                                onChange={(e) => setCertConfirm(e.target.checked)}
                                className="mt-1"
                              />
                              <span>I confirm all gates were actually checked and are ready.</span>
                            </label>
                            {valid && hasPermission(actor, "loop.publish")
                              ? primaryButton(
                                  "Certify all gates & Publish to Loop →",
                                  () => certifyAllGates(true),
                                  !certConfirm || certNote.trim().length < 8 || publishGates.isPending || publishGates.isError,
                                )
                              : primaryButton(
                                  "Certify all gates ✓",
                                  () => certifyAllGates(false),
                                  !certConfirm || certNote.trim().length < 8 || publishGates.isPending || publishGates.isError,
                                )}
                          </>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-muted">
                        Gate certification requires the title.approve permission (Super Admin).
                      </p>
                    )}
                  </section>
                  {valid && hasPermission(actor, "loop.publish") && pendingGates.length === 0
                    ? primaryButton("Publish to Loop →", publishToLoop)
                    : null}
                  {!valid ? (
                    <p className="text-sm">
                      Blocked: approved, unexpired Loop license required. Next action is in the
                      publish gates list above.
                    </p>
                  ) : null}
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
                </>
              )}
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
