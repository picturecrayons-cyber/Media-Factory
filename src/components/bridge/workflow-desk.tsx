import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getTitleWorkflow,
  getTitleRevenue,
  recordSettlementEvidence,
  reviewTitleWorkflow,
} from "@/lib/bridge/workflow";
import { approveBridgeDigitalLicense, submitLoopLicense } from "@/lib/bridge/title-licensing";
import { advanceTitle } from "@/lib/bridge/titles";
import { getTitleIngestSession, startOrResumeTitleIngest } from "@/lib/bridge/title-ingest-session";
import { listTitleAssets } from "@/lib/bridge/assets";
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
    queryKey: ["title-workflow", title.id],
    queryFn: () => getTitleWorkflow({ data: { titleId: title.id } }),
    enabled: Boolean(actor.internalRole) || actor.accountType !== "buyer",
  });
  const ingestAssets = useQuery({
    queryKey: ["title-assets", title.id],
    queryFn: () => listTitleAssets({ data: { titleId: title.id } }),
    enabled: Boolean(actor.internalRole) || actor.accountType !== "buyer",
  });
  const ingestSession = useQuery({
    queryKey: ["title-ingest-session", title.id],
    queryFn: () => getTitleIngestSession({ data: { titleId: title.id } }),
    enabled: (Boolean(actor.internalRole) || actor.accountType !== "buyer") &&
      ["DRAFT", "UPLOADING", "PREPARING"].includes(title.status),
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
        qc.invalidateQueries({ queryKey: ["bridge-title", title.id] }),
        qc.invalidateQueries({ queryKey: ["title-assets", title.id] }),
        qc.invalidateQueries({ queryKey: ["title-ingest-session", title.id] }),
        qc.invalidateQueries({ queryKey: ["loop-pub", title.id] }),
        qc.invalidateQueries({ queryKey: ["bridge-titles"] }),
        qc.invalidateQueries({ queryKey: ["loop-publication-readiness"] }),
        qc.invalidateQueries({ queryKey: ["bridge-audit"] }),
        qc.invalidateQueries({ queryKey: ["title-revenue", title.id] }),
      ]);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Action failed"),
  });
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [agreement, setAgreement] = useState("");
  const [ownership, setOwnership] = useState("");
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
  const grantsByAgreement = grants.reduce<Record<string, typeof grants>>((groups, grant) => {
    const reference = grant.evidence[0]?.agreementReference ?? "Not recorded";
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
              <div className="space-y-3">
                {["DRAFT", "UPLOADING", "PREPARING"].includes(title.status) ? (
                  <p className="text-xs text-muted" role="status">
                    {ingestSession.isPending
                      ? "Checking title ingest session…"
                      : ingestSession.isError
                        ? "Title ingest session status is unavailable. Refresh before continuing."
                        : ingestSession.data
                          ? `Ingest session active · ${ingestSession.data.sessionId}`
                          : "No title ingest session has been initialized yet."}
                  </p>
                ) : null}
                <p role="status" aria-live="polite">
                  {title.status === "QC_REVIEW" && !hasPermission(actor, "title.qc_review")
                    ? "Submitted successfully. Your title is now in the Bridge QC queue. No further Studio action is needed unless QC requests changes."
                    : title.status === "DRAFT"
                      ? "Ingest has not started. Start ingest opens the upload stage; it does not upload or verify the film."
                      : title.status === "UPLOADING"
                        ? "Ingest stage is open. Upload the main film and vertical poster in Upload Files. Package preparation unlocks only after both are storage-verified."
                        : title.status === "PREPARING"
                          ? "Package preparation is open. Submit for QC is available only when the current main film and vertical poster are storage-verified."
                          : `Lifecycle: ${title.status}. QC: ${workflow.data?.qc?.status ?? "Not reviewed"}.`}
                </p>
                {["DRAFT", "UPLOADING", "PREPARING"].includes(title.status) ? (
                  <section className="rounded-xl border border-line p-3" aria-label="Ingest readiness">
                    <h3 className="text-sm font-semibold">Ingest package readiness</h3>
                    {ingestAssets.isPending ? (
                      <p className="mt-2 text-xs text-muted">Checking uploaded files…</p>
                    ) : ingestAssets.isError ? (
                      <p className="mt-2 text-xs text-red-500" role="alert">
                        File readiness unavailable. Refresh before advancing.
                      </p>
                    ) : (
                      <ul className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
                        {([
                          ["Main film", ["master"], true],
                          ["Vertical poster", ["poster_vertical", "poster"], true],
                          ["Horizontal artwork", ["poster_horizontal"], false],
                          ["Thumbnail", ["thumbnail"], false],
                          ["Trailer", ["screener"], false],
                          ["Subtitles", ["subtitle"], false],
                          ["Censor certificate", ["censor_certificate"], false],
                        ] as const).map(([label, kinds, required]) => {
                          const matching = ingestAssets.data?.assets.filter((asset) =>
                            (kinds as readonly string[]).includes(asset.kind),
                          ) ?? [];
                          const ready = matching.some((asset) => asset.verified);
                          const pending = matching.some((asset) => !asset.verified);
                          return (
                            <li key={label} className="flex items-center justify-between gap-2">
                              <span>{label}{required ? " · Required" : " · Optional"}</span>
                              <span className={ready ? "text-emerald-600" : "text-amber-600"}>
                                {ready ? "Storage verified" : pending ? "Verification pending" : "Not uploaded"}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    <p className="mt-2 text-xs text-muted">
                      A file is Ready only after server-side storage verification. Upload files from the Upload Files section.
                    </p>
                  </section>
                ) : null}
                {canOperateOnTitle(actor, title, "title.advance_upload", "title.ingest_internal") &&
                ["DRAFT", "UPLOADING", "PREPARING"].includes(title.status)
                  ? button(
                      title.status === "DRAFT"
                        ? "Start ingest"
                        : title.status === "UPLOADING"
                          ? "Prepare package"
                          : "Submit for QC",
                      async () => {
                        if (title.status === "DRAFT") {
                          await startOrResumeTitleIngest({ data: { titleId: title.id } });
                        }
                        return advanceTitle({
                          data: {
                            id: title.id,
                            to:
                              title.status === "DRAFT"
                                ? "UPLOADING"
                                : title.status === "UPLOADING"
                                  ? "PREPARING"
                                  : "QC_REVIEW",
                          },
                        });
                      },
                      title.status === "UPLOADING" || title.status === "PREPARING"
                        ? ingestAssets.isPending ||
                          ingestAssets.isError ||
                          !ingestAssets.data?.readiness.mainFilmVerified ||
                          !ingestAssets.data?.readiness.artworkVerified
                        : false,
                    )
                  : null}
              </div>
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
              {title.id === "cb8c141dc72d727a53a4f35d8851e100" ? (
              <details className="rounded-xl border border-line p-3">
                <summary className="cursor-pointer text-sm font-semibold">＋ Create digital licence proposal</summary>
                <p className="mt-2 text-xs text-muted">Jananam · Digital TVOD · Non-exclusive · 80% rights holder / 20% Loop · agreement-defined window. Owner acceptance and evidence-based Bridge approval are required.</p>
                {canOperateOnTitle(actor, title, "title.update_own", "title.license") ? (
                  <form
                    className="mt-3 grid gap-3 sm:grid-cols-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      action.mutate(() =>
                        submitLoopLicense({
                          data: {
                            titleId: title.id,
                            territories: ["WORLDWIDE"],
                            languages: [title.language],
                            windowStart: new Date(start).toISOString(),
                            windowEnd: new Date(end).toISOString(),
                            exclusivity: "NON_EXCLUSIVE",
                            agreementReference: agreement,
                            ownershipReference: ownership,
                            rightsOwnerSharePct: 80,
                            distributorSharePct: 20,
                          },
                        }),
                      );
                    }}
                  >
                    {input("License starts", start, setStart, "datetime-local")}
                    {input("License ends", end, setEnd, "datetime-local")}
                    {input("Agreement reference", agreement, setAgreement)}
                    {input("Ownership evidence reference", ownership, setOwnership)}
                    <p className="text-xs text-muted">Rights holder share: 80% · Crayons Loop: 20% · TVOD · non-exclusive · dates from executed agreement</p>
                    <button
                      disabled={action.isPending || !start || !end || agreement.trim().length < 8 || ownership.trim().length < 8}
                      className="rounded-lg border border-line px-4 py-2 text-sm sm:col-span-2"
                    >
                      {action.isPending ? "Saving…" : "Save draft"}
                    </button>
                  </form>
                ) : null}
              </details>
              ) : null}
              {input("Legal review note", note, setNote)}
              <p className="text-xs text-muted" aria-live="polite">
                {note.trim().length < 8
                  ? `Enter at least 8 characters (${note.trim().length}/8).`
                  : "Review note meets the minimum length."}
              </p>
              {Object.entries(grantsByAgreement).map(([reference, agreementGrants]) => {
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
                            {index + 1}. {grant.status} · {grant.exclusivity} · {grant.languages.join(", ")} · {new Date(grant.window_start).toLocaleDateString()}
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
                          {selectedGrant.window_start} → {selectedGrant.window_end}
                        </p>
                        <p className="break-all text-xs text-muted">Grant record: {selectedGrant.id}</p>
                        <div className="space-y-2 rounded-lg border border-line bg-surface p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h4 className="text-sm font-semibold">Rights review checklist</h4>
                            <span className="text-xs text-muted">Evidence-based · no automatic approval</span>
                          </div>
                          {(() => {
                            const evidence = selectedGrant.evidence?.[0];
                            const terms = evidence?.commercialTerms;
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
                              ["Ownership evidence reference recorded", Boolean(evidence?.ownershipReference?.trim())],
                              ["Agreement reference recorded", Boolean(evidence?.agreementReference?.trim())],
                              ["NON-EXCLUSIVE terms recorded", selectedGrant.exclusivity === "NON_EXCLUSIVE"],
                              ["Rights-holder 80% / Loop 20% · TVOD", validSplit],
                              ["Territory, language and validity window recorded", selectedGrant.territories.length > 0 && selectedGrant.languages.length > 0 && validWindow],
                              ["Super Admin legal approval recorded", selectedGrant.status === "VALID"],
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
                                  <p>Ownership ref: {evidence?.ownershipReference || "Not recorded"}</p>
                                  <p>Agreement ref: {evidence?.agreementReference || "Not recorded"}</p>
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
                            selectedGrant.evidence?.[0]?.agreementReference?.trim() &&
                            selectedGrant.evidence?.[0]?.ownershipReference?.trim()
                          );
                          if (titleLicense?.status === "PENDING_OWNER_ACCEPTANCE") {
                            return <p className="text-xs text-muted">Waiting for the registered title owner to accept this exact title licence.</p>;
                          }
                          return titleLicense?.status === "OWNER_ACCEPTED" &&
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
                        {selectedGrant.status === "DRAFT" &&
                        title.status === "RIGHTS_REVIEW" &&
                        hasPermission(actor, "title.rights_review") ? (
                          <div className="flex flex-wrap gap-2 border-t border-line pt-3">
                            {button(
                              "Review existing rights grant",
                              () =>
                                reviewTitleWorkflow({
                                  data: {
                                    titleId: title.id,
                                    stage: "LEGAL",
                                    decision: "APPROVE",
                                    note,
                                    grantId: selectedGrant.id,
                                  },
                                }),
                              note.trim().length < 8,
                            )}
                          </div>
                        ) : null}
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
                        commercialTerms: valid.evidence[0]?.commercialTerms,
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
