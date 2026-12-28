import { canOperateOnTitle } from "@/lib/bridge/rbac";
import { OwnerTitleLicenseDesk } from "@/components/bridge/title-license-desk";
import { AgreementDesk } from "@/components/bridge/agreement-desk";
import { usePersistedTick } from "@/components/bridge/persisted-tick";
import { tickKey } from "@/lib/bridge/tick-persist";
import { WorkflowDesk, type WorkflowStage } from "@/components/bridge/workflow-desk";
import { publicationIsActive } from "@/lib/bridge/workflow-policy";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { advanceTitle, getTitle, updateTitle } from "@/lib/bridge/titles";
import { BRIDGE_LOOP_LANES, loopStageType } from "@/lib/bridge/loop-lanes";
import {
  abortAssetMultipart,
  beginAssetMultipart,
  commitAssetMultipart,
  confirmAssetUpload,
  listTitleAssets,
  listProductionAssets,
  requestAssetDownload,
  requestAssetUpload,
} from "@/lib/bridge/assets";
import { getLoopPublication, getTitleGateSummary } from "@/lib/bridge/loop-publication";
import type { BridgeActor } from "@/lib/bridge/session";
import { MASTER_LANGUAGES, type BridgeTitle, type MasterLanguage } from "@/lib/bridge/types";
import {
  OTT_INGEST_SPEC,
  getOttIngestAccept,
  validateArtworkOrientation,
  validateOttIngestFile,
} from "@/lib/bridge/ott-ingest-spec";
import { asciiUploadName } from "@/lib/bridge/latin1";
import {
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_GB,
  MULTIPART_MIN_FILE,
  partSizeFor,
  plainUploadError,
  type UploadSession,
  loadedBytes,
  nextPart,
  partCount,
  partSlice,
  sameUploadFile,
  sessionStorageKey,
} from "@/lib/bridge/multipart-upload";
import { AssetPosterSlot, AssetPreviewGallery } from "@/components/bridge/asset-preview-gallery";
import { NextMovementBanner, StatusBadge, type NextTurn } from "@/components/bridge/ia-clarity";
import { listBridgeAgreementDrafts } from "@/lib/bridge/agreement-drafts";
import { getOwnTitleLicenses, getOwnerChainOfTitleRequest } from "@/lib/bridge/title-licensing";
import { getOwnerAgreementNextStep } from "@/lib/bridge/owner-notification-reconciliation";

export const Route = createFileRoute("/title/$id")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  // Direct CTA deep-link: notification/command opens the exact stage.
  validateSearch: (search: Record<string, unknown>): { stage?: WorkflowStage } => ({
    stage: (["Prepare", "Business", "Distribution", "Revenue"] as const).includes(search.stage as WorkflowStage)
      ? (search.stage as WorkflowStage)
      : undefined,
  }),
  component: TitlePage,
});

const WORKSPACE_TABS = ["Overview", "Files", "Production"] as const;
type WorkspaceTab = (typeof WORKSPACE_TABS)[number];

function LaneStore({ titleId, stored, locked }: { titleId: string; stored: string; locked: boolean }) {
  const qc = useQueryClient();
  const [value, setValue] = useState(stored);
  const save = useMutation({
    mutationFn: (contentType: string) => updateTitle({ data: { id: titleId, contentType } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["bridge-title", titleId] }),
  });
  return (
    <label className="mt-4 block text-sm">
      Stored for Loop preview
      <select
        value={value}
        disabled={locked || save.isPending}
        onChange={(event) => {
          const next = event.target.value;
          setValue(next);
          save.mutate(next);
        }}
        className="mt-1 h-11 w-full max-w-sm rounded-lg border border-line-strong bg-elevated px-3"
      >
        {BRIDGE_LOOP_LANES.map((lane) => (
          <option key={lane.id} value={lane.loopType}>{lane.label}</option>
        ))}
      </select>
      <span className="mt-1 block text-xs text-muted">
        {locked ? "Locked after prepare. Staff can still correct it before publish." : "Saved on the Bridge title. Loop shows it only after TVOD publish."}
        {save.isError ? ` ${save.error instanceof Error ? save.error.message : "Could not save."}` : ""}
      </span>
    </label>
  );
}

// Owner lifecycle action (plain language). Same permission + status guards
// and transitions the WorkflowDesk Prepare stage used before the clean
// owner workspace hid the internal tabs.
function OwnerLifecycleAction({
  title,
  actor,
}: {
  title: BridgeTitle;
  actor: BridgeActor;
}) {
  const qc = useQueryClient();
  const [error, setError] = useState("");
  const advance = useMutation({
    mutationFn: (to: "UPLOADING" | "PREPARING" | "QC_REVIEW") =>
      advanceTitle({ data: { id: title.id, to } }),
    onSuccess: async () => {
      setError("");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["bridge-title", title.id] }),
        qc.invalidateQueries({ queryKey: ["title-workflow", title.id] }),
        qc.invalidateQueries({ queryKey: ["bridge-titles"] }),
      ]);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Could not continue. Please retry."),
  });
  if (
    !canOperateOnTitle(actor, title, "title.advance_upload", "title.ingest_internal") ||
    !["DRAFT", "UPLOADING", "PREPARING"].includes(title.status)
  ) {
    return null;
  }
  const next =
    title.status === "DRAFT"
      ? { label: "Start uploading", to: "UPLOADING" as const }
      : title.status === "UPLOADING"
        ? { label: "Prepare my film", to: "PREPARING" as const }
        : { label: "Submit for review", to: "QC_REVIEW" as const };
  return (
    <section aria-label="Upload progress" className="rounded-2xl border border-line bg-surface p-4">
      <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted">1 · Upload</p>
      <ol role="status" className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
        <li><strong className="text-fg">1</strong> Upload the main film</li>
        <li><strong className="text-fg">2</strong> Add the posters</li>
        <li><strong className="text-fg">3</strong> Submit for review</li>
      </ol>
      <button
        type="button"
        disabled={advance.isPending}
        onClick={() => advance.mutate(next.to)}
        className="mt-3 inline-flex min-h-11 items-center rounded-full bg-fg px-5 text-sm font-semibold text-bg disabled:opacity-60"
      >
        {advance.isPending ? "Please wait…" : next.label}
      </button>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-red-500">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function TitlePage() {
  const { id } = Route.useParams();
  return (
    <RequireBridge>
      {(actor) => (
        <BridgeShell actor={actor} title={actor.accountType === "buyer" && !actor.internalRole ? "Buyer listing" : "Title Workspace"}>
          <TitleBody id={id} actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function TitleBody({ id, actor }: { id: string; actor: BridgeActor }) {
  const [chosenTab, setChosenTab] = useState<WorkspaceTab | null>(null);
  const search = Route.useSearch();
  const [stage, setStage] = useState<WorkflowStage>(search.stage ?? "Prepare");
  const buyerView = actor.accountType === "buyer" && !actor.internalRole;
  // Each stage is its own page: switching opens at the top.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [stage]);

  const titleQ = useQuery({
    // The same title has a redacted Buyer DTO and a full internal DTO.
    queryKey: ["bridge-title", id, actor.userId, actor.internalRole ?? actor.accountType],
    queryFn: () => getTitle({ data: { id } }),
  });
  const assetsQ = useQuery({
    queryKey: ["bridge-assets", id, actor.userId],
    queryFn: () => listTitleAssets({ data: { titleId: id } }),
    enabled: !buyerView,
  });
  const productionAssetsQ = useQuery({
    queryKey: ["bridge-production-assets", id, actor.userId, actor.internalRole ?? actor.accountType],
    queryFn: () => listProductionAssets({ data: { titleId: id } }),
    enabled: !buyerView,
  });
  // Internal-only endpoint (title.read_catalog); owners must not call it.
  const pubQ = useQuery({
    queryKey: ["loop-pub", id, actor.userId],
    queryFn: () => getLoopPublication({ data: { bridgeTitleId: id } }),
    enabled: Boolean(actor.internalRole),
  });

  const agreementQ = useQuery({
    queryKey: ["agreement-drafts", id],
    queryFn: () => listBridgeAgreementDrafts({ data: { titleId: id } }),
    enabled: !buyerView && (actor.internalRole === "super_admin" || !actor.internalRole),
  });
  const gateSummaryQ = useQuery({
    queryKey: ["title-gate-summary", id, actor.userId],
    queryFn: () => getTitleGateSummary({ data: { titleId: id } }),
    enabled: !buyerView,
  });
  const ownerLicensesQ = useQuery({
    queryKey: ["bridge-owner-licenses", id, actor.userId],
    queryFn: () => getOwnTitleLicenses({ data: { titleId: id } }),
    enabled: !buyerView && (!actor.internalRole || actor.userId === titleQ.data?.title?.ownerUserId),
    staleTime: 30_000,
  });
  const ownerEvidenceQ = useQuery({
    queryKey: ["bridge-owner-chain-of-title", id, actor.userId],
    queryFn: () => getOwnerChainOfTitleRequest({ data: { titleId: id } }),
    enabled: !buyerView && !actor.internalRole,
    staleTime: 15_000,
  });
  const title = titleQ.data?.title;
  const assets = assetsQ.data?.assets ?? [];
  const productionAssets = productionAssetsQ.data?.assets ?? [];
  const pub = pubQ.data?.publication;
  const activeTab: WorkspaceTab = buyerView
    ? "Overview"
    : chosenTab ?? (title && ["DRAFT", "UPLOADING", "PREPARING"].includes(title.status) ? "Files" : "Overview");
  const visibleTabs = buyerView ? (["Overview"] as const) : actor.internalRole ? WORKSPACE_TABS : (["Files", "Overview"] as const);

  if (titleQ.isPending) return <p className="text-sm text-muted">Loading title workspace…</p>;
  if (titleQ.isError)
    return <p role="alert">Title workspace unavailable: {titleQ.error.message}</p>;
  if (!title) return <p className="text-sm text-muted">Title not found.</p>;

  // Single source of truth: server gate booleans computed from the same
  // predicates as the Publish to Loop checklist, for every role.
  const gates = gateSummaryQ.data;
  const qcReady = Boolean(gates?.qcCurrent);
  const legalReady = Boolean(gates?.licenceAccepted);
  const rightsReady = Boolean(gates?.legalApproved && gates?.validGrant);
  const packageReady = Boolean(
    qcReady && rightsReady && gates?.ottReady && gates?.packagingComplete &&
    gates?.curationApproved && gates?.deliveryReady,
  );
  const distributionReady = Boolean(
    gates?.published ||
    (pub && publicationIsActive(pub.authorizationStatus, pub.windowStart, pub.windowEnd)),
  );
  const internalView = Boolean(actor.internalRole);
  const ownerView = !internalView && !buyerView;
  const plainStatus = distributionReady
    ? "Live on Loop"
    : title.status === "LIVE_FOR_BUYERS"
      ? "Live"
      : title.status === "IN_NEGOTIATION"
        ? "In discussion"
        : title.status === "LICENSED"
          ? "Licensed"
          : title.status === "DELIVERED"
            ? "Delivered"
            : title.status === "LICENSING_READY"
              ? "Ready"
              : ["DRAFT", "UPLOADING", "PREPARING"].includes(title.status)
                ? "Preparing your film"
                : "With Bridge for review";
  // Plain status for everyone (2026-12-20): raw codes like RIGHTS_REVIEW
  // never stand alone; the badge says Completed/Accepted/Rejected/Pending.
  const statusLabel = plainStatus;

  // Next movement: whose move is next, clear for Super Admin and owner
  // alike (Abijith, 2026-12-19). One banner at the very top of the title.
  const agreementStatus = agreementQ.data?.drafts?.[0]?.status;
  const ownerLicense = ownerLicensesQ.data?.licenses[0];
  const ownerAgreementStep = ownerLicense
    ? getOwnerAgreementNextStep(ownerLicense.status, ownerLicense.chain_of_title_owner_action_required)
    : null;
  // Solo operator: Super Admin may also be the registered owner — owner
  // actions are then still "Your turn", never "nothing to do".
  const ownerTurn = ownerView || title.ownerUserId === actor.userId;
  const preparing = ["DRAFT", "UPLOADING", "PREPARING"].includes(title.status);
  const movement: { turn: NextTurn; action: string; detail: string } = distributionReady
    ? { turn: "done", action: "Live on Loop 🎉", detail: "Nothing to do — the film is streaming." }
      : agreementStatus === "SENT"
        ? ownerTurn
          ? { turn: "you", action: "Accept & sign the agreement", detail: "Open 2 · Agreement below, read it, and sign. That is the only next step." }
          : { turn: "owner", action: "Owner signs the agreement", detail: "Agreement sent — waiting for owner signature. Super Admin: nothing to do now; you will be notified when signed." }
        : agreementStatus === "CHANGES_REQUESTED"
          ? ownerTurn
            ? { turn: "bridge", action: "Bridge is fixing the agreement", detail: "Nothing to do — Bridge will notify you when it is resent." }
            : { turn: "super_admin", action: "Fix the agreement and resend", detail: "Owner asked for changes. Open Business, fix, and send again." }
          : (agreementStatus === "SIGNED" || legalReady) && !rightsReady
            ? ownerTurn && ownerLicensesQ.isPending
              ? { turn: "bridge", action: "Checking required documents", detail: "Checking the signed agreement and chain-of-title status before showing the next step." }
              : ownerTurn && ownerLicensesQ.isError
                ? { turn: "bridge", action: "Unable to verify the next step", detail: "Refresh this workspace to check the current agreement and required documents." }
                : ownerTurn && ownerLicense?.status === "OWNER_ACCEPTED" && ownerAgreementStep?.ownerActionRequired
                  ? { turn: "you", action: "Provide the chain-of-title document", detail: ownerAgreementStep.message }
                  : !internalView
                    ? { turn: "bridge", action: "Bridge legal approval", detail: ownerAgreementStep?.message ?? "You signed. Nothing to do — Bridge will notify you." }
                    : { turn: "super_admin", action: "Legal approve, then publish", detail: "Owner accepted/signed. Check documents, legal-approve in Business, then Publish to Loop." }
            : gates?.licenceProposed && !legalReady
              ? ownerTurn
                ? { turn: "you", action: "Accept the licence proposal", detail: "Bridge sent a proposal — open 2 · Agreement below and accept it. That is the only next step." }
                : { turn: "owner", action: "Owner accepts the licence proposal", detail: "Proposal sent — waiting for owner acceptance. Super Admin: nothing to do now." }
              : preparing
              ? ownerTurn
                ? { turn: "you", action: "Upload your film files", detail: "Main film first, then posters, then submit for review." }
                : { turn: "owner", action: "Owner uploads the film files", detail: "Waiting on the owner. Super Admin: nothing to do now." }
            : !legalReady
              ? !internalView
                ? { turn: "bridge", action: "Bridge will send the agreement", detail: "Nothing to do — you will be notified to sign." }
                : { turn: "super_admin", action: "Send the agreement to owner", detail: "Open Business: check details, tick confirmations, Send to owner." }
              : packageReady
                ? !internalView
                  ? { turn: "bridge", action: "Bridge is publishing your film", detail: "Nothing to do — Bridge will notify you when live." }
                  : { turn: "super_admin", action: "Publish to Loop", detail: "Every gate passes. Publish at ₹99 rent from Distribution." }
                : !internalView
                  ? { turn: "bridge", action: "Bridge is reviewing your film", detail: "Nothing to do right now. Bridge will notify you." }
                  : { turn: "super_admin", action: "Finish the release gates", detail: "Open Distribution and clear the remaining gates, then publish." };

  return (
    <div className="space-y-4 pb-20">
      {!buyerView ? <NextMovementBanner {...movement} /> : null}
      {ownerView ? (
        <section aria-label="Your next step" className="rounded-2xl border-2 border-accent/50 bg-surface p-4">
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted">
            {distributionReady ? "3 · Status" : ["DRAFT", "UPLOADING", "PREPARING"].includes(title.status) ? "1 · Upload" : ownerAgreementStep?.kind === "CHAIN_OF_TITLE" ? "2 · Required document" : !legalReady ? "2 · Agreement" : "3 · Status"}
          </p>
          <p className="mt-1 font-display text-xl font-semibold">
            {distributionReady ? "Your film is live 🎉" : ["DRAFT", "UPLOADING", "PREPARING"].includes(title.status) ? (title.status === "DRAFT" ? "Start uploading" : title.status === "UPLOADING" ? "Prepare my film" : "Submit for review") : ownerAgreementStep?.kind === "CHAIN_OF_TITLE" ? "Provide the chain-of-title document" : !legalReady ? "Check your agreement" : "Bridge is reviewing your film"}
          </p>
          <p className="mt-1 text-sm leading-6 text-muted">
            {distributionReady ? "Nothing to do — your film is streaming." : ["DRAFT", "UPLOADING", "PREPARING"].includes(title.status) ? "First click: the dark button in the Upload section below. Agreement and Status come after." : ownerAgreementStep?.kind === "CHAIN_OF_TITLE" ? ownerAgreementStep.message : !legalReady ? "First click: Agreement below. Review and sign when Bridge sends it." : ownerAgreementStep?.message ?? "Nothing to do right now. Bridge will notify you."}
          </p>
          {ownerAgreementStep?.kind === "CHAIN_OF_TITLE" ? (
            <div className="mt-4 rounded-xl border border-line bg-elevated/40 p-3" aria-live="polite">
              <p className="text-sm font-semibold">Private chain-of-title handoff</p>
              {ownerEvidenceQ.isPending ? <p className="mt-1 text-sm text-muted">Checking document status…</p> : null}
              {ownerEvidenceQ.isError ? <p role="alert" className="mt-1 text-sm text-muted">Document status could not be checked. Please retry.</p> : null}
              {ownerEvidenceQ.data?.status === "MISSING" ? <p className="mt-1 text-sm text-muted">Bridge still needs this document. Use the private handoff arranged by Bridge Legal; this status is not proof of upload.</p> : null}
              {ownerEvidenceQ.data?.status === "UPLOAD_PENDING" ? <p className="mt-1 text-sm text-muted">The document upload is awaiting secure verification.</p> : null}
              {ownerEvidenceQ.data?.status === "REVIEW_PENDING" ? <p className="mt-1 text-sm text-muted">Document securely received. Bridge Legal review is pending; your title is not legally cleared yet.</p> : null}
              {ownerEvidenceQ.data?.status === "ACCEPTED" ? <p className="mt-1 text-sm text-muted">Bridge Legal has accepted the chain-of-title evidence. Publication remains a separate review and approval.</p> : null}
              {ownerEvidenceQ.data?.status === "CHANGES_REQUESTED" || ownerEvidenceQ.data?.status === "REJECTED" ? <p role="alert" className="mt-1 text-sm text-muted">Bridge Legal requested an updated document: {ownerEvidenceQ.data.reviewReason ?? "Check your private Bridge notification."}</p> : null}
            </div>
          ) : null}
          <nav aria-label="Film sections" className="mt-3 grid grid-cols-3 gap-2">
            {([["1 · Upload", "Prepare"], ["2 · Agreement", "Business"], ["3 · Status", "Distribution"]] as const).map(([label, s]) => (
              <button key={label} type="button" aria-current={stage === s ? "page" : undefined}
                onClick={() => { setStage(s); if (s === "Prepare") setChosenTab("Files"); }}
                className={`min-h-11 rounded-full border px-3 text-sm ${stage === s ? "border-accent bg-accent-soft/50 font-semibold text-fg" : "border-line text-muted hover:text-fg"}`}>
                {label}
              </button>
            ))}
          </nav>
        </section>
      ) : (
        <WorkflowDesk title={title} actor={actor} stage={stage} onStageChange={setStage} gates={gates} />
      )}
      {stage !== "Prepare" ? (
        <p className="text-sm text-muted">
          <span className="font-semibold text-fg">{title.name}</span>
          {title.language ? ` · ${title.language}` : ""}
          {title.year ? ` · ${title.year}` : ""} · {statusLabel}
        </p>
      ) : null}
      {stage === "Business" ? (
        <>
          {ownerView ? (
            <section aria-label="Your agreement" className="space-y-3 rounded-2xl border-2 border-accent bg-surface p-4">
              <div>
                <h2 className="font-display text-lg font-semibold">Your agreement</h2>
                <p className="text-sm text-muted">
                  Review and sign your agreement here when Bridge sends it. After signing, this workspace will show any remaining owner document requirement or the next Bridge Legal step.
                </p>
              </div>
              <AgreementDesk key={title.id} title={title} actor={actor} />
            </section>
          ) : null}
          <OwnerTitleLicenseDesk actor={actor} titleId={title.id} ownerUserId={title.ownerUserId} section="business" />
        </>
      ) : stage === "Distribution" ? (
        <OwnerTitleLicenseDesk actor={actor} titleId={title.id} ownerUserId={title.ownerUserId} section="distribution" />
      ) : null}
      {assetsQ.isError && stage === "Prepare" ? <p role="alert">Assets unavailable: {assetsQ.error.message}</p> : null}
      {stage === "Prepare" ? (
      <section className="rounded-2xl border border-line bg-surface p-4">
        <div className="grid grid-cols-[84px_1fr] gap-4 sm:grid-cols-[120px_1fr]">
          <AssetPosterSlot assets={assets} titleName={title.name} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted">
                  Title
                </p>
                <h1 className="mt-0.5 font-display text-xl font-semibold text-fg sm:text-2xl">
                  {title.name}
                </h1>
                <p className="mt-1 text-sm text-muted">
                  {title.language}
                  {title.year ? ` · ${title.year}` : ""}
                  {title.runtimeMinutes ? ` · ${title.runtimeMinutes} min` : ""}
                </p>
              </div>
              <StatusBadge status={distributionReady ? "PUBLISHED" : title.status} label={statusLabel} />
            </div>
            {title.synopsis ? (
              <details className="group mt-2 max-w-3xl"><summary className="cursor-pointer text-sm leading-6 text-muted line-clamp-2 group-open:line-clamp-none">{title.synopsis}</summary></details>
            ) : null}
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {title.credits?.some((c) => c.role === "Director") ? (
                <span>
                  <span className="text-muted">Director</span> ·{" "}
                  {title.credits
                    .filter((c) => c.role === "Director")
                    .map((c) => c.name)
                    .join(", ")}
                </span>
              ) : null}
              {title.credits?.some((c) => c.role === "Cast") ? (
                <span>
                  <span className="text-muted">Cast</span> ·{" "}
                  {title.credits
                    .filter((c) => c.role === "Cast")
                    .map((c) => c.name)
                    .join(", ")}
                </span>
              ) : null}
            </div>
            {internalView ? (
              <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]" aria-label="Publish gate summary">
                <span className="rounded-full border border-line px-3 py-1">QC {qcReady ? "✓ Completed" : "○ Pending"}</span>
                <span className="rounded-full border border-line px-3 py-1">Rights {rightsReady ? "✓ Accepted" : "○ Pending"}</span>
                <span className="rounded-full border border-line px-3 py-1">Licensing {legalReady ? "✓ Accepted" : "○ Pending"}</span>
                <span className="rounded-full border border-line px-3 py-1">Publish {distributionReady ? "✓ Completed · Live" : packageReady ? "○ Pending · Ready to publish" : "○ Pending"}</span>
              </div>
            ) : null}
            {!buyerView && !ownerView ? (
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => { setStage("Prepare"); setChosenTab("Files"); }}
                  className="rounded-full border border-line px-5 py-2.5 text-sm font-semibold text-muted transition hover:border-accent hover:text-fg"
                >
                  Upload files
                </button>
                
              </div>
            ) : null}
          </div>
        </div>
      </section>
      ) : null}

      {ownerView && stage === "Prepare" ? (
        <>
        <OwnerLifecycleAction title={title} actor={actor} />
        <FilesPanel canUploadStreamingCopy={canOperateOnTitle(actor, title, "asset.sign_upload", "title.ingest_internal")} canUpload={canOperateOnTitle(actor, title, "asset.sign_upload", "title.ingest_internal") && ["DRAFT", "UPLOADING", "PREPARING"].includes(title.status)} titleId={id} userId={actor.userId} assets={assets} onAssetsChanged={() => assetsQ.refetch()} />
        </>
      ) : buyerView || stage === "Prepare" ? (
      <>
      <nav
        aria-label="Title Workspace Sections"
        className="flex gap-1 overflow-x-auto border-b border-line pb-3"
      >
        {visibleTabs.map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setChosenTab(tab)}
            className={`whitespace-nowrap rounded-full border px-4 py-2 text-xs ${activeTab === tab ? "border-accent bg-accent-soft/50 font-semibold text-fg" : "border-transparent text-muted hover:bg-surface hover:text-fg"}`}
          >
            {actor.internalRole ? tab : tab === "Overview" ? "Details" : tab}
          </button>
        ))}
      </nav>

      {activeTab === "Overview" ? (
        <section className="rounded-2xl border border-line bg-surface p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted">Metadata</p>
              <h2 className="mt-0.5 font-display text-lg font-semibold">Title details</h2>
            </div>
            <StatusBadge status={distributionReady ? "PUBLISHED" : title.status} label={statusLabel} />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
            <Metric label="Original title" value={title.nameMl || "—"} />
            <Metric label="Content type" value={loopStageType(title.contentType)} />
            <Metric label="Language" value={title.language || "—"} />
            <Metric label="Year" value={title.year ? String(title.year) : "—"} />
            <Metric label="Runtime" value={title.runtimeMinutes ? `${title.runtimeMinutes} min` : "—"} />
            <Metric label="Country" value={title.countryOfOrigin || "—"} />
            <Metric label="Release date" value={title.releaseDate || "—"} />
            <Metric label="Director" value={title.credits?.filter((c) => c.role === "Director").map((c) => c.name).join(", ") || "—"} />
            <Metric label="Producer" value={title.credits?.filter((c) => c.role === "Producer").map((c) => c.name).join(", ") || "—"} />
          </div>
          {!buyerView ? (
            <>
              {internalView ? <LaneStore key={title.contentType} titleId={title.id} stored={loopStageType(title.contentType)} locked={false} /> : null}
              {title.synopsis ? <p className="mt-4 text-sm leading-6 text-muted">{title.synopsis}</p> : null}
              {internalView ? (
              <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Metric label="QC" value={qcReady ? "✓ Completed" : "○ Pending"} />
                <Metric label="Rights" value={rightsReady ? "✓ Accepted" : "○ Pending"} />
                <Metric label="Licensing" value={legalReady ? "✓ Accepted" : "○ Pending"} />
                <Metric label="Publish" value={distributionReady ? "✓ Completed · Live" : packageReady ? "○ Pending · Ready" : "○ Pending"} />
              </div>
              ) : null}
            </>
          ) : null}
        </section>
      ) : activeTab === "Files" && !buyerView ? (
        <FilesPanel
          canUploadStreamingCopy={canOperateOnTitle(actor, title, "asset.sign_upload", "title.ingest_internal")}
          canUpload={
            canOperateOnTitle(actor, title, "asset.sign_upload", "title.ingest_internal") &&
            ["DRAFT", "UPLOADING", "PREPARING"].includes(title.status)
          }
          titleId={id}
          userId={actor.userId}
          assets={assets}
          onAssetsChanged={() => assetsQ.refetch()}
        />
      ) : activeTab === "Production" && !buyerView ? (
        <ProductionAssetsPanel
          titleId={title.id}
          masterLanguage={title.masterLanguage ?? null}
          locked={!actor.internalRole && !["DRAFT", "UPLOADING", "PREPARING"].includes(title.status)}
          assets={productionAssets}
          loading={productionAssetsQ.isPending}
          error={productionAssetsQ.error instanceof Error ? productionAssetsQ.error.message : null}
        />
      ) : null}
      </>
      ) : null}
      {!buyerView && stage === "Prepare" ? (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 px-4 py-3 backdrop-blur">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
            <p className="min-w-0 truncate text-xs text-muted">
              {distributionReady ? "Live on Loop" : !legalReady ? "Next: agreement" : internalView ? (!packageReady ? "Next: finish release gates" : "Ready to publish") : "With Bridge for review"}
            </p>
            <button
              type="button"
              onClick={() => setStage(distributionReady || (internalView && packageReady) ? "Distribution" : !legalReady ? "Business" : internalView ? "Distribution" : "Business")}
              className={`shrink-0 rounded-full px-5 py-2.5 text-sm font-semibold ${internalView && packageReady && !distributionReady ? "bg-fg text-bg" : "border border-line text-muted transition hover:border-accent hover:text-fg"}`}
            >
              {distributionReady ? "View status" : internalView && packageReady ? "Publish to Loop" : !legalReady ? "Agreement" : internalView ? "Distribution" : "View updates"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line bg-elevated/40 px-3 py-2">
      <p className="text-[11px] text-muted">{label}</p>
      <p className="truncate text-sm font-semibold">{value}</p>
    </div>
  );
}

function formatProductionBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

type ProductionAssetView = {
  id: string;
  category: string;
  fileName: string;
  fileSize: number;
  contentType: string | null;
  sourceKind: string | null;
  verifiedSource: boolean;
};

function ProductionAssetsPanel({
  titleId,
  masterLanguage,
  locked,
  assets,
  loading,
  error,
}: {
  titleId: string;
  masterLanguage: MasterLanguage | null;
  locked: boolean;
  assets: ProductionAssetView[];
  loading: boolean;
  error: string | null;
}) {
  const qc = useQueryClient();
  const saveLanguage = useMutation({
    mutationFn: (nextLanguage: MasterLanguage | null) => updateTitle({ data: { id: titleId, masterLanguage: nextLanguage } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["bridge-title", titleId] });
    },
  });
  const videos = assets.filter((asset) => asset.category === "raw_video");
  const artwork = assets.filter((asset) => asset.category === "stills");
  const documents = assets.filter((asset) => asset.category === "documents");
  const other = assets.filter((asset) => !["raw_video", "stills", "documents"].includes(asset.category));
  return (
    <section className="rounded-2xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted">Production</p>
          <h2 className="mt-1 font-display text-xl font-semibold">Linked production assets</h2>
          <p className="mt-1 text-sm text-muted">References to verified files already stored in Bridge. Originals remain in their existing OCI locations.</p>
        </div>
        <span className="rounded-full border border-line px-3 py-1 text-xs font-semibold">
          {assets.length} linked
        </span>
      </div>
      <div className="mt-5 max-w-md rounded-xl border border-line bg-elevated/30 p-4">
        <label className="block text-sm font-semibold" htmlFor="bridge-master-language">Master language</label>
        <select
          id="bridge-master-language"
          value={masterLanguage ?? ""}
          disabled={locked || saveLanguage.isPending}
          onChange={(event) => saveLanguage.mutate(event.target.value === "" ? null : event.target.value as MasterLanguage)}
          className="mt-2 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3"
        >
          <option value="">Select master language</option>
          {MASTER_LANGUAGES.map((item) => (
            <option key={item} value={item}>{item}</option>
          ))}
        </select>
        <p className="mt-2 text-xs text-muted">
          Applies to the master language for this title. It does not change or move any stored files.
          {locked ? " Editing is locked for this title status." : ""}
          {saveLanguage.isError ? ` ${saveLanguage.error instanceof Error ? saveLanguage.error.message : "Could not save language."}` : ""}
        </p>
      </div>
      {error ? <p role="alert" className="mt-4 text-sm text-red-600">Production assets unavailable: {error}</p> : null}
      {loading ? <p className="mt-4 text-sm text-muted">Loading Production register…</p> : null}
      {!loading && !error && assets.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-line p-5 text-sm text-muted">
          No verified files are linked to the Production register for this title yet. Unverified uploads and legacy migration entries are not presented as ready assets.
        </div>
      ) : null}
      {!loading && !error && assets.length > 0 ? (
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {[
            { label: "Video files", items: videos },
            { label: "Artwork & stills", items: artwork },
            { label: "Documents & subtitles", items: documents },
            { label: "Other linked files", items: other },
          ].map((group) => (
            <div key={group.label} className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">{group.label}</h3>
                <span className="text-xs text-muted">{group.items.length} files</span>
              </div>
              {group.items.length === 0 ? (
                <p className="rounded-lg border border-line p-3 text-xs text-muted">No files linked in this category.</p>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {group.items.map((asset) => (
                    <article key={asset.id} className="rounded-xl border border-line bg-elevated/30 p-2.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="line-clamp-2 break-all text-xs font-medium">{asset.fileName}</p>
                          <p className="mt-1 text-xs text-muted">
                            {(asset.sourceKind || asset.category).replaceAll("_", " ")} · {formatProductionBytes(asset.fileSize)}
                            {asset.contentType ? ` · ${asset.contentType}` : ""}
                          </p>
                        </div>
                        <span className="rounded-full border border-line px-2 py-1 text-[10px] font-semibold">
                          {asset.verifiedSource ? "Verified source" : "Reference"}
                        </span>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

type SimpleAssetKind = "master" | "streaming_copy" | "poster_vertical" | "poster_horizontal" | "thumbnail" | "subtitle" | "screener" | "censor_certificate";
type UploadProgress = {
  kind: SimpleAssetKind;
  phase: "preparing" | "transferring" | "verifying" | "refreshing";
  percent: number | null;
  etaSeconds: number | null;
  loaded: number;
  total: number;
};

function formatEta(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds)) return "Calculating time remaining…";
  if (seconds <= 0) return "Almost done";
  if (seconds < 60) return `About ${Math.ceil(seconds)} sec remaining`;
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.ceil(seconds % 60);
  return remainder ? `About ${minutes} min ${remainder} sec remaining` : `About ${minutes} min remaining`;
}

function notifyUpload(message: string) {
  // Keep notifications in the page by default. Use a desktop notification only
  // when the user has already granted permission; never prompt unexpectedly.
  if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
    try {
      new Notification("Crayons Bridge · Upload", { body: message });
    } catch {
      // The accessible in-page status remains available if desktop notifications fail.
    }
  }
}

function FilesPanel({
  titleId,
  userId,
  assets,
  onAssetsChanged,
  canUpload,
  canUploadStreamingCopy,
}: {
  canUpload: boolean;
  canUploadStreamingCopy?: boolean;
  titleId: string;
  userId: string;
  assets: Array<{
    id: string;
    kind: string;
    contentType: string | null;
    byteSize: number | null;
    verified: boolean;
  }>;
  onAssetsChanged: () => Promise<unknown> | unknown;
}) {
  const [uploadingKinds, setUploadingKinds] = useState<SimpleAssetKind[]>([]);
  const [queuedKinds, setQueuedKinds] = useState<SimpleAssetKind[]>([]);
  // Owner declaration tick persists per user + title: tick once, marked.
  const [declared, setDeclared] = usePersistedTick(tickKey(userId, titleId, "owner-declaration"));
  const [showMasterHelp, setShowMasterHelp] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [messageKind, setMessageKind] = useState<"status" | "success" | "error">("status");
  // Separate error state: a queued/next upload announcing status must not
  // remove the error modal before the user taps OK.
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [notificationPermission, setNotificationPermission] = useState<"default" | "granted" | "denied" | "unsupported">(() =>
    typeof window === "undefined" || !("Notification" in window) ? "unsupported" : Notification.permission,
  );
  const [progressByKind, setProgressByKind] = useState<Partial<Record<SimpleAssetKind, UploadProgress>>>({});
  const uploadXhrRef = useRef(new Map<SimpleAssetKind, XMLHttpRequest>());
  const cancelRequestedRef = useRef(new Set<SimpleAssetKind>());
  // Invalidates any in-flight preparation/confirmation continuation after cancel or a newer attempt.
  const uploadAttemptRef = useRef(new Map<SimpleAssetKind, number>());
  const activeMultipart = useRef(new Map<SimpleAssetKind, UploadSession>());
  const uploadQueueRef = useRef<Array<{ kind: SimpleAssetKind; file: File }>>([]);
  const activeUploadsRef = useRef(0);
  const MAX_PARALLEL_UPLOADS = 3;
  function setProgressFor(kind: SimpleAssetKind, value: UploadProgress | null) {
    setProgressByKind((prev) => {
      const next = { ...prev };
      if (value) next[kind] = value; else delete next[kind];
      return next;
    });
  }
  const announcedPause = useRef<string | null>(null);

  useEffect(() => {
    for (const kind of ["master", "streaming_copy", "screener", "poster", "poster_vertical", "poster_horizontal", "thumbnail", "subtitle", "censor_certificate"] as SimpleAssetKind[]) {
      if (uploadingKinds.includes(kind)) continue;
      const session = readUploadSession(titleId, kind);
      if (!session) continue;
      if (verifiedFor(assets, kind)) {
        clearUploadSession(titleId, kind);
        continue;
      }
      const key = `${session.assetId}:${session.completedParts.length}:${session.committed}`;
      if (announcedPause.current === key) return;
      announcedPause.current = key;
      const percent = Math.floor((loadedBytes(session.completedParts, session.fileSize, session.partSize) / session.fileSize) * 100);
      announce(
        session.committed
          ? `${kindLabel(kind)} received safely — Bridge is verifying it in the background. You can upload the next file now. Do not upload ${kindLabel(kind)} again.`
          : `${kindLabel(kind)} paused at ${percent}%. Choose the same file to continue. A refresh or connection drop keeps the completed parts.`,
      );
      return;
    }
  }, [assets, titleId, uploadingKinds]);

  function announce(text: string, kind: "status" | "success" | "error" = "status", desktop = false) {
    if (kind === "error") {
      setErrorMessage(text);
    } else {
      setMessage(text);
      setMessageKind(kind);
    }
    if (desktop) notifyUpload(text);
  }

  // Error modal: OK / Escape dismisses and the upload inputs are already reset
  // (FileTypeCard clears its input on change), so the next file can be chosen
  // immediately — the app is ready for the next upload as soon as OK is tapped.
  useEffect(() => {
    if (!errorMessage) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setErrorMessage(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [errorMessage]);

  async function withTimeout<T>(operation: Promise<T>, timeoutMs: number, phase: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<T>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`${phase} timed out. Please retry the upload.`)), timeoutMs);
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  function transferWithProgress(kind: SimpleAssetKind, url: string, method: string, file: File, contentType: string) {
    return new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      uploadXhrRef.current.set(kind, xhr);
      const startedAt = Date.now();
      xhr.open(method, url, true);
      xhr.setRequestHeader("content-type", contentType);
      xhr.timeout = 0;
      xhr.upload.onprogress = (event) => {
        const total = event.lengthComputable ? event.total : file.size;
        const loaded = Math.min(event.loaded, total);
        const elapsedSeconds = Math.max((Date.now() - startedAt) / 1000, 0.25);
        const bytesPerSecond = loaded / elapsedSeconds;
        const etaSeconds = bytesPerSecond > 0 ? Math.max(0, (total - loaded) / bytesPerSecond) : null;
        setProgressFor(kind, {
          kind,
          phase: "transferring",
          percent: total > 0 ? Math.min(100, Math.floor((loaded / total) * 100)) : null,
          etaSeconds,
          loaded,
          total,
        });
      };
      xhr.onload = () => {
        uploadXhrRef.current.delete(kind);
        if (xhr.status >= 200 && xhr.status < 300) resolve();
        else reject(new Error(`Upload failed (${xhr.status}). No Ready status was set; please retry.`));
      };
      xhr.onerror = () => {
        uploadXhrRef.current.delete(kind);
        reject(new TypeError("The browser could not reach OCI storage. Check the OCI bucket CORS rule for this Preview origin, PUT method and Content-Type header."));
      };
      xhr.ontimeout = () => {
        uploadXhrRef.current.delete(kind);
        reject(new Error("File transfer timed out. No Ready status was set; select the file again to retry."));
      };
      xhr.onabort = () => {
        uploadXhrRef.current.delete(kind);
        reject(new Error(cancelRequestedRef.current.has(kind)
          ? "Upload cancelled. The asset was not marked Ready; select the file again to retry."
          : "File transfer was interrupted. The asset was not marked Ready; select the file again to retry."));
      };
      xhr.send(file);
    });
  }

  function putPart(kind: SimpleAssetKind, url: string, blob: Blob, contentType: string, onLoaded: (loaded: number) => void) {
    return new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      uploadXhrRef.current.set(kind, xhr);
      let stall: ReturnType<typeof setTimeout> | undefined;
      const bump = () => {
        if (stall) clearTimeout(stall);
        stall = setTimeout(() => xhr.abort(), 90_000);
      };
      xhr.open("PUT", url, true);
      xhr.setRequestHeader("content-type", contentType);
      xhr.timeout = 0;
      xhr.upload.onprogress = (event) => {
        bump();
        onLoaded(event.loaded);
      };
      xhr.onload = () => {
        if (stall) clearTimeout(stall);
        uploadXhrRef.current.delete(kind);
        if (xhr.status >= 200 && xhr.status < 300) resolve();
        else reject(new Error(`Part upload failed (${xhr.status}). Completed parts were kept. Choose the same file to continue.`));
      };
      xhr.onerror = () => {
        if (stall) clearTimeout(stall);
        uploadXhrRef.current.delete(kind);
        reject(new TypeError("connection"));
      };
      xhr.onabort = () => {
        if (stall) clearTimeout(stall);
        uploadXhrRef.current.delete(kind);
        reject(new Error(cancelRequestedRef.current.has(kind) ? "cancelled" : "stalled"));
      };
      bump();
      xhr.send(blob);
    });
  }

  async function runMultipart(kind: SimpleAssetKind, file: File, contentType: string, assertAttemptActive: () => void) {
    const existing = readUploadSession(titleId, kind);
    if (existing && !sameUploadFile(existing, file)) {
      throw new Error(`A paused ${kindLabel(kind)} upload is waiting for ${existing.fileName}. Choose that file to continue, or cancel it first.`);
    }
    let session = existing;
    if (!session) {
      const signed = await withTimeout(
        requestAssetUpload({ data: { titleId, kind, filename: asciiUploadName(file.name), contentType, byteSize: file.size, ownerDeclaration: true } }),
        20_000,
        "Upload URL preparation",
      );
      assertAttemptActive();
      const started = await withTimeout(
        beginAssetMultipart({ data: { assetId: signed.assetId, byteSize: file.size } }),
        20_000,
        "Multipart preparation",
      );
      assertAttemptActive();
      if (started.alreadyVerified) return signed.assetId;
      session = {
        version: 1,
        titleId,
        kind,
        assetId: signed.assetId,
        uploadId: started.uploadId,
        partBaseUrl: started.partBaseUrl,
        fileName: file.name,
        fileSize: file.size,
        lastModified: file.lastModified,
        partSize: partSizeFor(file.size),
        completedParts: [],
        committed: false,
        expiresAt: started.expiresAt,
      };
      writeUploadSession(session);
    }
    activeMultipart.current.set(kind, session);
    if (!session.committed) {
      const total = partCount(session.fileSize, session.partSize);
      setProgressFor(kind, {
        kind,
        phase: "transferring",
        percent: Math.floor((loadedBytes(session.completedParts, session.fileSize, session.partSize) / session.fileSize) * 100),
        etaSeconds: null,
        loaded: loadedBytes(session.completedParts, session.fileSize, session.partSize),
        total: session.fileSize,
      });
      announce(`Uploading ${kindLabel(kind)} in parts. A connection drop keeps the completed parts.`);
      for (let part = nextPart(session.completedParts, total); part !== null; part = nextPart(session.completedParts, total)) {
        assertAttemptActive();
        const { start, end } = partSlice(session.fileSize, part, session.partSize);
        const baseLoaded = loadedBytes(session.completedParts, session.fileSize, session.partSize);
        let sent = false;
        for (let attempt = 1; attempt <= 4 && !sent; attempt += 1) {
          assertAttemptActive();
          try {
            await putPart(kind, session.partBaseUrl + String(part), file.slice(start, end), contentType, (loaded) => {
              const transferred = Math.min(session!.fileSize, baseLoaded + loaded);
              setProgressFor(kind, {
                kind,
                phase: "transferring",
                percent: Math.floor((transferred / session!.fileSize) * 100),
                etaSeconds: null,
                loaded: transferred,
                total: session!.fileSize,
              });
            });
            sent = true;
          } catch (error) {
            const raw = error instanceof Error ? error.message : "";
            if (raw === "cancelled") throw new Error("Upload cancelled. The asset was not marked Ready.");
            if (attempt === 4) {
              throw new Error("Connection dropped. Choose the same file to continue. Completed parts were kept.");
            }
            await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
          }
        }
        session = { ...session, completedParts: [...session.completedParts, part] };
        writeUploadSession(session);
        activeMultipart.current.set(kind, session);
      }
      assertAttemptActive();
      await withTimeout(
        commitAssetMultipart({ data: { assetId: session.assetId, partBaseUrl: session.partBaseUrl } }),
        30_000,
        "Multipart commit",
      );
      session = { ...session, committed: true };
      writeUploadSession(session);
      activeMultipart.current.set(kind, session);
    }
    return session.assetId;
  }

  async function uploadFile(kind: SimpleAssetKind, file: File) {
    if (!declared) {
      announce("Please tick the owner declaration first — Bridge rule: only the rights owner or an authorised person may upload.", "error");
      return;
    }
    if (uploadingKinds.includes(kind) || queuedKinds.includes(kind)) {
      announce(`${kindLabel(kind)} is already uploading or queued. Other files can upload at the same time.`);
      return;
    }
    const filename = asciiUploadName(file.name);
    const contentType = file.type || "application/octet-stream";
    const validation = validateOttIngestFile({ kind, filename, contentType });
    if (!validation.ok) {
      announce(validation.message, "error");
      return;
    }
    if (["poster_vertical", "poster_horizontal", "thumbnail"].includes(kind)) {
      // Orientation check before upload: vertical slot = portrait image,
      // horizontal/thumbnail = landscape. Never map one into the other.
      try {
        const bitmap = await createImageBitmap(file);
        const orientation = validateArtworkOrientation({ kind, width: bitmap.width, height: bitmap.height });
        bitmap.close();
        if (!orientation.ok) {
          announce(orientation.message, "error");
          return;
        }
      } catch {
        // Dimension unreadable in this browser: server/kind mapping still
        // keeps slots strict; do not block a valid upload on the probe.
      }
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      announce(`This file is too large for Bridge upload (maximum ${MAX_UPLOAD_GB} GB). Export a smaller master (H.264/H.265) and try again — nothing was uploaded.`, "error");
      return;
    }

    uploadQueueRef.current.push({ kind, file });
    setQueuedKinds((prev) => [...prev, kind]);
    announce(`${kindLabel(kind)} queued. Up to ${MAX_PARALLEL_UPLOADS} files upload at the same time.`);
    pumpUploadQueue();
  }

  function pumpUploadQueue() {
    while (activeUploadsRef.current < MAX_PARALLEL_UPLOADS && uploadQueueRef.current.length > 0) {
      const next = uploadQueueRef.current.shift()!;
      activeUploadsRef.current += 1;
      setQueuedKinds((prev) => prev.filter((k) => k !== next.kind));
      void runUpload(next.kind, next.file).finally(() => {
        activeUploadsRef.current -= 1;
        pumpUploadQueue();
      });
    }
  }

  async function runUpload(kind: SimpleAssetKind, file: File) {
    const filename = asciiUploadName(file.name);
    const contentType = file.type || "application/octet-stream";
    cancelRequestedRef.current.delete(kind);
    const attemptId = (uploadAttemptRef.current.get(kind) ?? 0) + 1;
    uploadAttemptRef.current.set(kind, attemptId);
    const assertAttemptActive = () => {
      if (cancelRequestedRef.current.has(kind) || uploadAttemptRef.current.get(kind) !== attemptId) {
        throw new Error("Upload cancelled. No further transfer or confirmation will be started by this attempt.");
      }
    };
    setUploadingKinds((prev) => [...prev, kind]);
    setProgressFor(kind, { kind, phase: "preparing", percent: null, etaSeconds: null, loaded: 0, total: file.size });
    announce(`Preparing ${kindLabel(kind)}.`);
    try {
      let assetId: string;
      if (file.size > MULTIPART_MIN_FILE) {
        assetId = await runMultipart(kind, file, contentType, assertAttemptActive);
      } else {
      const signed = await withTimeout(
        requestAssetUpload({ data: { titleId, kind, filename, contentType, byteSize: file.size, ownerDeclaration: true } }),
        20_000,
        "Upload URL preparation",
      );

      // Cancellation can happen while URL preparation is pending. Never start a PUT for a stale attempt.
      assertAttemptActive();
      // Use the OCI pre-authenticated URL verbatim; rewriting its encoded path can invalidate it.
      setProgressFor(kind, { kind, phase: "transferring", percent: 0, etaSeconds: null, loaded: 0, total: file.size });
      announce(`Uploading ${kindLabel(kind)}…`);
      await transferWithProgress(kind, signed.url, signed.method, file, contentType);
      assertAttemptActive();
      assetId = signed.assetId;
      }

      setProgressFor(kind, { kind, phase: "verifying", percent: null, etaSeconds: null, loaded: file.size, total: file.size });
      announce(`✅ ${kindLabel(kind)} received safely. Bridge is verifying it in the background — you can upload the next file now. We will notify you when it is Ready.`);
      assertAttemptActive();
      // Large files copy inside OCI for minutes. Confirmation is idempotent,
      // so keep retrying while the server reports pending (or a single
      // attempt times out) instead of showing a false error.
      const verifyDeadline = Date.now() + 15 * 60_000;
      for (;;) {
        assertAttemptActive();
        let result: { verified: boolean; pending?: boolean } | null = null;
        try {
          result = await withTimeout(
            confirmAssetUpload({ data: { assetId, expectedByteSize: file.size } }),
            280_000,
            "Stored-object verification",
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : "";
          if (!message.includes("Stored-object verification timed out")) throw error;
        }
        if (result?.verified) break;
        if (Date.now() > verifyDeadline) {
          throw new Error("Verification is taking longer than usual. The file is stored safely — refresh the asset list in a few minutes to see it Ready. Do not upload it again.");
        }
        announce(`⏳ Still verifying ${kindLabel(kind)} in the background — large files take a few minutes. You can upload the next file now; this page refreshes automatically.`);
        await new Promise((resolve) => setTimeout(resolve, 5_000));
        void Promise.resolve(onAssetsChanged()).catch(() => undefined);
      }
      assertAttemptActive();

      setProgressFor(kind, { kind, phase: "refreshing", percent: null, etaSeconds: null, loaded: file.size, total: file.size });
      announce("Storage verified. Refreshing the asset list…");
      await withTimeout(Promise.resolve(onAssetsChanged()), 15_000, "Asset refresh");
      assertAttemptActive();
      clearUploadSession(titleId, kind);
      activeMultipart.current.delete(kind);
      setProgressFor(kind, null);
      announce(`${kindLabel(kind)} is ready.`, "success", true);
    } catch (error) {
      // A cancelled/superseded attempt must not overwrite the status of a newer upload.
      if (uploadAttemptRef.current.get(kind) !== attemptId) return;
      const raw = plainUploadError(error instanceof Error ? error.message : "Upload failed");
      setProgressFor(kind, null);
      const cancelled = cancelRequestedRef.current.has(kind);
      let detail = raw;
      if (raw.includes("STORAGE_UNAVAILABLE")) {
        detail = "Storage is temporarily unavailable. Nothing was marked Ready. Please select the file again in a few minutes.";
      } else if (error instanceof TypeError) {
        detail = "Connection to storage was interrupted. Nothing was marked Ready. Check your internet, then select the file again to retry.";
      } else if (raw.includes("Stored-object verification timed out")) {
        // A browser timeout cannot cancel server-side verification. Avoid claiming
        // the asset is unverified or encouraging a blind retry while that request runs.
        detail = `${raw} The server may still be finishing verification. Refresh the asset list and check its status before retrying.`;
      } else if (!cancelled && !raw.includes("No Ready status") && !raw.includes("Completed parts") && !raw.includes("paused")) {
        detail = `${raw} Refresh the asset list to confirm its status before retrying.`;
      }
      announce(detail, "error", true);
    } finally {
      if (uploadAttemptRef.current.get(kind) === attemptId) {
        uploadXhrRef.current.delete(kind);
        cancelRequestedRef.current.delete(kind);
        setUploadingKinds((prev) => prev.filter((k) => k !== kind));
      }
    }
  }

  function cancelUpload(kind: SimpleAssetKind) {
    const queuedAt = uploadQueueRef.current.findIndex((item) => item.kind === kind);
    if (queuedAt >= 0) {
      uploadQueueRef.current.splice(queuedAt, 1);
      setQueuedKinds((prev) => prev.filter((k) => k !== kind));
      announce(`${kindLabel(kind)} removed from the upload queue.`, "status", true);
      return;
    }
    cancelRequestedRef.current.add(kind);
    uploadAttemptRef.current.set(kind, (uploadAttemptRef.current.get(kind) ?? 0) + 1);
    uploadXhrRef.current.get(kind)?.abort();
    const session = activeMultipart.current.get(kind);
    activeMultipart.current.delete(kind);
    if (session) {
      clearUploadSession(session.titleId, session.kind);
      void abortAssetMultipart({ data: { assetId: session.assetId, partBaseUrl: session.partBaseUrl } }).catch(() => undefined);
    }
    setProgressFor(kind, null);
    announce(`${kindLabel(kind)} upload cancelled. You can choose a file again when ready.`, "status", true);
    setUploadingKinds((prev) => prev.filter((k) => k !== kind));
  }

  async function download(id: string) {
    const signed = await requestAssetDownload({ data: { assetId: id } });
    window.open(signed.url, "_blank", "noopener,noreferrer");
  }

  const groups: { title: string; hint: string; items: [SimpleAssetKind, string][] }[] = [
    {
      title: "1 · Picture",
      hint: "Main film is required. Streaming copy = smaller full film (1080p H.264/H.265 MP4, about 2–8 GB) — Loop plays it first for smooth playback; master stays safe. Trailer is optional.",
      items: [
        ["master", "Required"],
        ["streaming_copy", "For smooth Loop playback"],
        ["screener", "Optional"],
      ],
    },
    {
      title: "2 · Artwork",
      hint: "Vertical poster, horizontal artwork, and thumbnail.",
      items: [
        ["poster_vertical", "Recommended"],
        ["poster_horizontal", "Recommended"],
        ["thumbnail", "Recommended"],
      ],
    },
    {
      title: "3 · Documents",
      hint: "Add these only if you have them.",
      items: [
        ["subtitle", "Optional"],
        ["censor_certificate", "Optional"],
      ],
    },
  ];
  const phaseSteps = [
    ["preparing", "Prepare"],
    ["transferring", "Transfer"],
    ["verifying", "Verify"],
    ["refreshing", "Refresh"],
  ] as const;
  const readyCount = groups
    .flatMap((group) => group.items)
    .filter(([kind]) => kind !== "streaming_copy" && verifiedFor(assets, kind)).length;

  const verifyingKinds = Object.values(progressByKind).filter((p) => p && (p.phase === "verifying" || p.phase === "refreshing")).map((p) => p!.kind);
  const processingAssets = assets.filter((asset) => !asset.verified);
  const backgroundVerifying = verifyingKinds.length > 0 || processingAssets.length > 0;
  const nextMissing = groups.flatMap((group) => group.items).find(([kind]) => kind !== "streaming_copy" && !verifiedFor(assets, kind) && !uploadingKinds.includes(kind) && !queuedKinds.includes(kind));
  // Auto-refresh while Bridge verifies in the background so Ready appears
  // without the user reloading or feeling stuck.
  useEffect(() => {
    if (!backgroundVerifying) return;
    const timer = setInterval(() => { void Promise.resolve(onAssetsChanged()).catch(() => undefined); }, 10_000);
    return () => clearInterval(timer);
  }, [backgroundVerifying, onAssetsChanged]);

  return (
    <section className="rounded-2xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted">1 · Upload</p>
          <h2 className="mt-0.5 font-display text-lg font-semibold">Upload package</h2>
          <p className="mt-1 text-sm text-muted">{readyCount} of 7 ready ✓ · Main film first, then posters.</p>
        </div>
      </div>

      {backgroundVerifying ? (
        <div className="mt-4 flex items-start gap-3 rounded-2xl border border-accent/40 bg-accent-soft p-4" role="status" aria-live="polite">
          <span className="mt-0.5 h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-accent border-t-transparent" aria-hidden="true" />
          <div className="text-sm">
            <p className="font-semibold">Bridge is verifying your file in the background ⏳</p>
            <p className="mt-1 text-muted">
              File received safely — no need to wait or upload it again.
              {nextMissing ? <> You can upload the next file now: <strong className="text-fg">{kindLabel(nextMissing[0])}</strong>.</> : " All files are in."}
              {" "}This page refreshes automatically and we will notify you when it shows Ready ✓.
            </p>
          </div>
        </div>
      ) : null}
      {message ? (
        <p
          className={`mt-4 rounded-lg border px-3 py-2 text-sm ${messageKind === "success" ? "border-green-300 bg-green-50 text-green-800" : "border-line bg-elevated text-fg"}`}
          role="status"
          aria-live="polite"
        >
          {message}
        </p>
      ) : null}
      {errorMessage ? (
        <div
          className="fixed inset-0 z-[200] grid place-items-center bg-black/50 p-4"
          role="presentation"
          onClick={() => setErrorMessage(null)}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-label="Upload problem"
            className="w-full max-w-sm rounded-2xl border border-line bg-surface p-5 text-center shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-2xl" aria-hidden="true">⚠️</p>
            <h3 className="mt-2 font-display text-base font-semibold">Upload problem</h3>
            <p className="mt-2 text-sm text-muted">{errorMessage}</p>
            <button
              type="button"
              autoFocus
              onClick={() => setErrorMessage(null)}
              className="mt-4 w-full rounded-full bg-accent px-4 py-2.5 text-sm font-semibold text-white"
            >
              OK
            </button>
            <p className="mt-2 text-xs text-muted">Tap OK — then choose the next file. Bridge is ready.</p>
          </div>
        </div>
      ) : null}

      <label className="mt-4 flex items-start gap-3 rounded-2xl border border-line bg-elevated p-4 text-sm">
        <input type="checkbox" checked={declared} onChange={(e) => setDeclared(e.target.checked)} className="mt-1 h-4 w-4" />
        <span>
          <strong>I own this film</strong> (or the owner authorised me). I will give agreement / chain-of-title proof when Bridge asks.
        </span>
      </label>
      <p className="mt-2 text-xs text-muted">Up to {MAX_PARALLEL_UPLOADS} files upload together. If internet drops, choose the same file to continue.</p>

      {Object.values(progressByKind).map((progress) => progress ? (
        <div key={progress.kind} className="mt-4 rounded-2xl border border-accent/30 bg-accent-soft p-4" aria-label={`Upload progress ${kindLabel(progress.kind)}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-base font-semibold">{kindLabel(progress.kind)}</p>
              <p className="mt-1 text-sm text-muted">
                {progress.phase === "transferring" && progress.percent !== null
                  ? `${progress.percent}% · ${(progress.loaded / (1024 * 1024)).toFixed(1)} of ${(progress.total / (1024 * 1024)).toFixed(1)} MB · ${formatEta(progress.etaSeconds)}`
                  : progress.phase === "preparing" ? "Getting a secure upload link…"
                  : progress.phase === "verifying" ? "Checking the stored file. Do not upload it again yet."
                  : "Updating the file list…"}
              </p>
            </div>
            <button type="button" onClick={() => cancelUpload(progress.kind)} className="rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold">Cancel</button>
          </div>
          <ol className="mt-3 flex flex-wrap gap-2">
            {phaseSteps.map(([phase, label]) => (
              <li key={phase} className={`rounded-full border px-3 py-1 text-xs font-semibold ${progress.phase === phase ? "border-accent bg-accent-soft/50 text-fg" : "border-line bg-surface text-muted"}`}>{label}</li>
            ))}
          </ol>
          <div className="mt-3 h-3 overflow-hidden rounded-full bg-white" role="progressbar" aria-label="Upload transfer progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.phase === "transferring" ? progress.percent ?? 0 : undefined}>
            <div className={`h-full rounded-full bg-accent transition-[width] duration-200 ${progress.percent === null ? "w-1/3 animate-pulse" : ""}`} style={progress.percent === null ? undefined : { width: `${progress.percent}%` }} />
          </div>
        </div>
      ) : null)}
      {queuedKinds.length > 0 ? (
        <p className="mt-3 text-sm text-muted">Queued: {queuedKinds.map((kind) => kindLabel(kind)).join(", ")} — starts automatically.{" "}
          {queuedKinds.map((kind) => (<button key={kind} type="button" onClick={() => cancelUpload(kind)} className="ml-2 rounded-full border border-line px-2 py-0.5 text-xs font-semibold">Remove {kindLabel(kind)}</button>))}
        </p>
      ) : null}

      <div className="mt-4 space-y-4">
        {groups.map((group) => (
          <div key={group.title}>
            <div className="mb-3">
              <h3 className="text-sm font-semibold">{group.title}</h3>
              <p className="text-xs text-muted">
                {group.hint}
                {group.title.startsWith("1") ? (
                  <button
                    type="button"
                    onClick={() => setShowMasterHelp((v) => !v)}
                    aria-expanded={showMasterHelp}
                    title="Master export tip: use H.265 (HEVC) for a smaller file with streaming quality kept."
                    className="ml-2 inline-flex h-5 w-5 items-center justify-center rounded-full border border-line bg-surface text-[11px] font-bold text-accent"
                  >
                    i
                  </button>
                ) : null}
              </p>
              {group.title.startsWith("1") && showMasterHelp ? (
                <div className="mt-2 rounded-xl border border-accent/30 bg-accent-soft p-3 text-xs leading-5 text-fg" role="note">
                  <strong>Master export tip:</strong> export the main film as <strong>H.265 (HEVC)</strong> MP4/MOV at high quality, keeping the original resolution, frame rate and audio. The file becomes much smaller, and streaming quality is kept when the bitrate is high (about 20–40 Mbps for 1080p, 50–100 Mbps for 4K). Avoid huge uncompressed masters — Bridge accepts up to {MAX_UPLOAD_GB} GB.
                </div>
              ) : null}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {group.items.map(([kind, empty]) => {
                const verified = verifiedFor(assets, kind);
                return (
                  <FileTypeCard
                    key={kind}
                    kind={kind}
                    label={kindLabel(kind)}
                    status={verified ? "Ready" : empty}
                    busy={uploadingKinds.includes(kind) || queuedKinds.includes(kind)}
                    locked={false}
                    canUpload={kind === "streaming_copy" ? Boolean(canUploadStreamingCopy) : canUpload}
                    onFile={(file) => uploadFile(kind, file)}
                    onDownload={verified ? () => void download(verified.id) : undefined}
                  />
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3">
        {notificationPermission === "default" ? (
          <button
            type="button"
            onClick={() => {
              if ("Notification" in window) {
                void Notification.requestPermission().then((permission) => {
                  setNotificationPermission(permission);
                  if (permission === "granted") announce("Desktop notifications are on.");
                });
              }
            }}
            className="rounded-full border border-line px-3 py-1.5 text-xs font-semibold"
          >
            Notify me when a file is ready
          </button>
        ) : notificationPermission === "granted" ? (
          <span className="text-xs text-muted">You will be notified when a file is ready.</span>
        ) : null}
      </div>
      {assets.some((asset) => !asset.verified) ? (
        <p className="mt-4 text-sm text-muted">
          ⏳ Bridge is still verifying: {processingAssets.map((asset) => displayKind(asset.kind)).join(", ")}. You can upload other files now — this page refreshes automatically. Do not upload these again.
        </p>
      ) : null}
      <AssetPreviewGallery assets={assets} />
    </section>
  );
}

function readUploadSession(titleId: string, kind: string): UploadSession | null {
  try {
    const raw = localStorage.getItem(sessionStorageKey(titleId, kind));
    if (!raw) return null;
    const session = JSON.parse(raw) as UploadSession;
    if (session.version !== 1 || session.titleId !== titleId || session.kind !== kind || !Array.isArray(session.completedParts)) return null;
    if (session.expiresAt <= Date.now()) {
      localStorage.removeItem(sessionStorageKey(titleId, kind));
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

function writeUploadSession(session: UploadSession) {
  localStorage.setItem(sessionStorageKey(session.titleId, session.kind), JSON.stringify(session));
}

function clearUploadSession(titleId: string, kind: string) {
  localStorage.removeItem(sessionStorageKey(titleId, kind));
}

function displayKind(kind: string) {
  if (kind === "poster") return "Vertical poster";
  if (kind === "master" || kind === "streaming_copy" || kind === "screener" || kind === "poster_vertical" || kind === "poster_horizontal" || kind === "thumbnail" || kind === "subtitle" || kind === "censor_certificate") {
    return kindLabel(kind);
  }
  return kind.replaceAll("_", " ");
}

function kindLabel(kind: SimpleAssetKind) {
  if (kind === "master") return "Main film";
  if (kind === "streaming_copy") return "Streaming copy";
  if (kind === "screener") return "Trailer";
  if (kind === "poster_vertical") return "Vertical poster";
  if (kind === "poster_horizontal") return "Horizontal artwork";
  if (kind === "thumbnail") return "Thumbnail";
  if (kind === "subtitle") return "Subtitles";
  return "Censor certificate";
}

function verifiedFor(
  assets: Array<{ id: string; kind: string; verified: boolean }>,
  kind: SimpleAssetKind,
) {
  return assets.find((asset) => asset.verified && (asset.kind === kind || (kind === "poster_vertical" && asset.kind === "poster")));
}

function FileTypeCard({
  kind,
  label,
  status,
  busy,
  locked,
  onFile,
  onDownload,
  canUpload,
}: {
  canUpload: boolean;
  kind: SimpleAssetKind;
  label: string;
  status: string;
  busy: boolean;
  locked: boolean;
  onFile: (file: File) => void;
  onDownload?: () => void;
}) {
  const spec = OTT_INGEST_SPEC[kind];
  const ready = status === "Ready";
  return (
    <div className={`px-3 py-2.5 ${ready ? "bg-green-50/60" : ""}`}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden="true" className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold ${ready ? "bg-green-600 text-white" : "border border-line text-muted"}`}>{ready ? "✓" : "○"}</span>
          <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{label} <span className={`ml-1 text-xs font-semibold ${ready ? "text-green-700" : "text-muted"}`}>{ready ? "Ready" : status}</span></p>
          <p className="text-[11px] text-muted">
            {spec.extensions.map((ext) => ext.replace(".", "").toUpperCase()).join(", ")}
          </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <label className={`cursor-pointer rounded-full border px-3 py-1.5 text-xs font-semibold transition hover:border-accent hover:text-fg ${ready ? "border-line bg-surface text-muted" : "border-line-strong text-fg"} ${busy || locked || !canUpload ? "pointer-events-none opacity-50" : ""}`}>
            {busy ? "Uploading…" : ready ? "Replace" : "Upload"}
            <input
              className="sr-only"
              type="file"
              accept={getOttIngestAccept(kind)}
              disabled={busy || locked || !canUpload}
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                if (file) onFile(file);
                e.currentTarget.value = "";
              }}
            />
          </label>
          {onDownload ? (
            <button type="button" onClick={onDownload} className="rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold">
              Download
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
