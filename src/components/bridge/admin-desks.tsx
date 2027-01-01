import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ActorBadge, DoneCollapse, FilmStepper } from "@/components/bridge/ia-clarity";
import { filmFlowSteps, filmWaitingOn } from "@/lib/bridge/ia-clarity";
import { assignTitleOwner, listTitleOwnerStatus } from "@/lib/bridge/owner-assignment";
import { listTitles } from "@/lib/bridge/titles";
import { authorizeLoopPublication, listLoopPublicationReadiness, listLoopPublishRequests, rejectLoopPublishRequest, runLoopPublicationPreflight, suspendLoopPublication } from "@/lib/bridge/loop-publication";
import type { BridgeTitle } from "@/lib/bridge/types";
import { creditNames, metadataFieldState } from "@/lib/bridge/title-metadata";
import { PUBLISHING_STATE_LABEL, publishingUiState, type PublicationQueryState } from "@/lib/bridge/publishing-ui-state";
import { OWNER_ACCEPTED_LEGAL_PENDING_LABEL, ownerAcceptedLegalPending, releaseGateRows, type ReleaseGates } from "@/lib/bridge/release-gates";

export const PRODUCTION_TITLE_IDS = new Set([
  "cb8c141dc72d727a53a4f35d8851e100",
  "f15e0a5385aaf8365f6ad730de747da0",
  "858f0ec5a11bc9acd2e9c20266541a3a",
]);

/** Cap each fetch so a hanging request shows an error, never endless loading. */
function withTimeout<T>(fn: () => Promise<T>, ms = 12000): Promise<T> {
  return Promise.race([fn(), new Promise<never>((_, r) => setTimeout(() => r(new Error("timed out")), ms))]);
}

/** Shared production-film data for the separate Super Admin desk pages. */
const PUBLISHING_LIVE_REFRESH_MS = 10_000;

export function useProductionFilms({ live = false }: { live?: boolean } = {}) {
  // Publishing opts into short-interval, read-only refresh so changes made
  // by owners/reviewers in other sessions are reflected without a reload.
  // Background polling pauses when the tab is hidden; focus/reconnect refreshes.
  const liveRefresh = live
    ? { refetchInterval: PUBLISHING_LIVE_REFRESH_MS, refetchIntervalInBackground: false }
    : {};
  const titlesQ = useQuery({ queryKey: ["bridge-titles"], queryFn: () => withTimeout(() => listTitles()), retry: false, staleTime: 30_000, ...liveRefresh });
  const publicationsQ = useQuery({ queryKey: ["loop-publication-readiness"], queryFn: () => withTimeout(() => listLoopPublicationReadiness()), retry: false, staleTime: 30_000, ...liveRefresh });
  const requestsQ = useQuery({ queryKey: ["loop-publish-requests"], queryFn: () => withTimeout(() => listLoopPublishRequests()), retry: false, staleTime: 30_000, ...liveRefresh });
  const ownersQ = useQuery({ queryKey: ["title-owner-status"], queryFn: () => withTimeout(() => listTitleOwnerStatus()), retry: false, staleTime: 30_000 });
  const titles = (titlesQ.data?.titles ?? []).filter((t) => PRODUCTION_TITLE_IDS.has(t.id));
  const publications = (publicationsQ.data?.titles ?? []).filter((i) => PRODUCTION_TITLE_IDS.has(i.id));
  return { titlesQ, publicationsQ, requestsQ, ownersQ, titles, publications,
    requests: requestsQ.data?.requests ?? [], owners: ownersQ.data?.titles ?? [] };
}

/** Active work stays in the queue; published films move to a compact completed list. */
export function FilmFlowList() {
  const { titles, publications, owners, titlesQ } = useProductionFilms();
  if (titlesQ.isPending) return <p className="text-sm text-muted">Loading films…</p>;
  if (!titles.length) return <p className="text-sm text-muted">No production films returned.</p>;
  const publishedTitles = titles.filter((title) =>
    Boolean(publications.find((item) => item.id === title.id)?.publication?.published),
  );
  const activeTitles = titles.filter((title) => !publishedTitles.some((item) => item.id === title.id));
  return (
    <section aria-label="Film progress" className="space-y-3 rounded-2xl border border-line bg-surface p-4">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Next action — active film workflows</h3>
      {activeTitles.length ? activeTitles.map((title) => {
        const pub = publications.find((i) => i.id === title.id);
        const owner = owners.find((o) => o.titleId === title.id);
        const steps = filmFlowSteps({
          licenceStatus: owner?.licenceStatus ?? null,
          licenceUpdatedAt: owner?.licenceUpdatedAt ?? null,
          published: Boolean(pub?.publication?.published),
          ready: Boolean(pub?.ready),
        });
        return (
          <div key={title.id} className="space-y-2 border-t border-line pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <a href={"/title/" + title.id} className="text-sm font-semibold hover:underline">{title.name}</a>
              <span className="flex items-center gap-2 text-xs text-muted">Next action <ActorBadge actor={filmWaitingOn(steps)} /></span>
            </div>
            <FilmStepper steps={steps} />
          </div>
        );
      }) : <p className="text-sm text-muted">No pending film workflow actions.</p>}
      {publishedTitles.length ? (
        <details className="border-t border-line pt-3">
          <summary className="cursor-pointer text-sm font-semibold">Published on Loop ({publishedTitles.length})</summary>
          <ul className="mt-2 space-y-2">
            {publishedTitles.map((title) => (
              <li key={title.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <a href={"/title/" + title.id} className="font-medium hover:underline">{title.name}</a>
                <a className="text-xs font-semibold text-accent hover:underline" href={"https://crayonsloop.in/title/" + title.slug} target="_blank" rel="noreferrer">View on Loop</a>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

type PublicationReadinessItem = {
  id: string;
  slug: string;
  ready: boolean;
  blockers: string[];
  metadataVerified?: boolean;
  artworkVerified?: boolean;
  hasPoster?: boolean;
  gates?: ReleaseGates;
  publication: {
    authorizationStatus: string;
    published: boolean;
    listed: boolean;
    exploitationModels?: string[];
  } | null;
};

type PublishRequestItem = { titleId: string; titleName: string; requestedAt: string | null; note: string | null };

/**
 * Read-only public-metadata preview for Publishing. Shows exactly what
 * the signed Loop catalogue may project, with Missing / Unverified /
 * Verified per field. Artwork is never rendered or signed here: it is
 * "Verified" only with strict OCI provenance (verified key +
 * timestamp + SHA-256, checked server-side), otherwise Unverified.
 */
function MetadataPreview({ title, readiness }: { title: BridgeTitle; readiness?: PublicationReadinessItem }) {
  const verified = Boolean(readiness?.metadataVerified);
  const description = title.longSynopsis?.trim() || title.synopsis?.trim() || "";
  const rows: Array<{ label: string; value: string; state: ReturnType<typeof metadataFieldState> }> = [
    { label: "Description", value: description, state: metadataFieldState(Boolean(description), verified) },
    { label: "Original title", value: title.originalTitle ?? "", state: metadataFieldState(Boolean(title.originalTitle), verified) },
    { label: "Director", value: creditNames(title.credits, "Director").join(", "), state: metadataFieldState(creditNames(title.credits, "Director").length > 0, verified) },
    { label: "Producer", value: creditNames(title.credits, "Producer").join(", "), state: metadataFieldState(creditNames(title.credits, "Producer").length > 0, verified) },
    { label: "Cast", value: creditNames(title.credits, "Cast").join(", "), state: metadataFieldState(creditNames(title.credits, "Cast").length > 0, verified) },
    { label: "Genres", value: (title.genres ?? []).join(", "), state: metadataFieldState((title.genres ?? []).length > 0, verified) },
    {
      label: "Artwork",
      value: readiness?.artworkVerified ? "OCI provenance verified" : readiness?.hasPoster ? "Poster present, provenance not verified" : "",
      state: metadataFieldState(Boolean(readiness?.hasPoster), Boolean(readiness?.artworkVerified)),
    },
  ];
  return (
    <details className="mt-2 rounded-xl border border-line bg-elevated/50 p-3">
      <summary className="cursor-pointer text-xs font-semibold">Public metadata preview (read-only)</summary>
      <dl className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
        {rows.map((row) => (
          <div key={row.label} className="flex flex-wrap items-baseline gap-2">
            <dt className="font-semibold">{row.label}:</dt>
            <dd className="min-w-0 text-muted">{row.value || "—"}</dd>
            <span className={row.state === "verified" ? "font-semibold text-emerald-500" : row.state === "missing" ? "font-semibold text-accent" : "font-semibold text-amber-500"}>
              {row.state === "verified" ? "Verified" : row.state === "missing" ? "Missing" : "Unverified"}
            </span>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-[11px] text-muted">
        Only verified metadata is projected to Loop. Artwork provenance above is a verification signal: an already-authorized poster stays available on Loop while provenance is Unverified, and no artwork is rendered or signed in this preview.
      </p>
    </details>
  );
}

export function ReleasePreflight({ titles, publications, requests, publicationQueryState, onRetryPublicationStatus }: { titles: BridgeTitle[]; publications: PublicationReadinessItem[]; requests: PublishRequestItem[]; publicationQueryState: PublicationQueryState; onRetryPublicationStatus?: () => void }) {
  const queryClient = useQueryClient();
  const [results, setResults] = useState<Record<string, {
    eligible: boolean;
    reasons: string[];
    request?: { territories: string[]; languages: string[]; exploitationModels: string[]; windowStart: string; windowEnd: string };
    authorized?: boolean;
    confirming?: boolean;
    rightsConfirmed?: boolean;
  }>>({});
  const [runningId, setRunningId] = useState<string | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);

  async function refreshPublicationState() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["loop-publication-readiness"] }),
      queryClient.invalidateQueries({ queryKey: ["bridge-titles"] }),
      queryClient.invalidateQueries({ queryKey: ["loop-publish-requests"] }),
    ]);
  }

  async function run(titleId: string) {
    setRunningId(titleId);
    setRequestError(null);
    try {
      const result = await runLoopPublicationPreflight({ data: { bridgeTitleId: titleId } });
      setResults((current) => ({
        ...current,
        [titleId]: {
          eligible: result.eligible,
          reasons: result.reasons,
          confirming: result.eligible,
          rightsConfirmed: false,
          request: result.request ? {
            territories: result.request.territories,
            languages: result.request.languages,
            exploitationModels: result.request.exploitationModels,
            windowStart: result.request.windowStart,
            windowEnd: result.request.windowEnd,
          } : undefined,
        },
      }));
    } catch (error) {
      setRequestError(error instanceof Error ? error.message : "Preflight unavailable");
    } finally {
      setRunningId(null);
    }
  }

  async function authorize(titleId: string) {
    const result = results[titleId];
    if (!result?.eligible || !result.request || result.authorized || !result.rightsConfirmed) return;
    setRunningId(titleId);
    setRequestError(null);
    try {
      await authorizeLoopPublication({
        data: {
          bridgeTitleId: titleId,
          destination: "CRAYONS_LOOP",
          territories: result.request.territories,
          languages: result.request.languages,
          exploitationModels: result.request.exploitationModels as ("SVOD" | "TVOD" | "AVOD" | "FREE" | "PROMOTIONAL")[],
          windowStart: result.request.windowStart,
          windowEnd: result.request.windowEnd,
          accessTier: "TVOD",
        },
      });
      setResults((current) => ({
        ...current,
        [titleId]: { ...current[titleId], authorized: true, confirming: false },
      }));
      await refreshPublicationState();
    } catch (error) {
      setRequestError(error instanceof Error ? error.message : "Loop publication failed");
    } finally {
      setRunningId(null);
    }
  }

  async function unpublish(titleId: string) {
    setRunningId(titleId);
    setRequestError(null);
    try {
      await suspendLoopPublication({ data: { bridgeTitleId: titleId, reason: "Super Admin unpublish" } });
      setResults((current) => {
        const next = { ...current };
        delete next[titleId];
        return next;
      });
      await refreshPublicationState();
    } catch (error) {
      setRequestError(error instanceof Error ? error.message : "Loop unpublish failed");
    } finally {
      setRunningId(null);
    }
  }

  async function rejectRequest(titleId: string) {
    const reason = window.prompt("Reason to send the cinema owner (what must change before publishing):");
    if (!reason || reason.trim().length < 4) return;
    setRunningId(titleId);
    setRequestError(null);
    try {
      await rejectLoopPublishRequest({ data: { titleId, reason: reason.trim() } });
      await refreshPublicationState();
    } catch (error) {
      setRequestError(error instanceof Error ? error.message : "Reject failed");
    } finally {
      setRunningId(null);
    }
  }

  return (
    <section className="space-y-3 rounded-2xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Submissions inbox — Publish to Loop</h3>
        <span className="text-[11px] text-muted">Rights, QC and legal gates are checked before publishing</span>
      </div>
      {(() => {
        const isPublishedTitle = (title: BridgeTitle) =>
          Boolean(publications.find((item) => item.id === title.id)?.publication?.published) ||
          Boolean(results[title.id]?.authorized);
        const activeTitles = titles.filter((title) => !isPublishedTitle(title));
        const publishedTitles = titles.filter((title) => isPublishedTitle(title));
        const renderTitle = (title: BridgeTitle) => {
        const result = results[title.id];
        const readiness = publications.find((item) => item.id === title.id);
        const published = Boolean(readiness?.publication?.published) || Boolean(result?.authorized);
        // Fail closed: until the authoritative readiness query loads for
        // this title, status is unknown — never offer Publish.
        const uiState = publishingUiState({
          queryState: publicationQueryState,
          readinessPresent: Boolean(readiness),
          published,
          blockers: readiness?.blockers ?? [],
          preflightEligible: result?.eligible,
          preflightBlocked: Boolean(result && !result.eligible),
        });
        const statusKnown = uiState !== "checking" && uiState !== "unavailable";
        const gates = readiness?.gates;
        const blocked = uiState === "blocked";
        const blockerReasons = result && !result.eligible ? result.reasons : (readiness?.blockers ?? []);
        return (
          <div key={title.id} className="border-t border-line pt-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{title.name}</p>
                <p className="text-xs text-muted">{title.language} · {title.status.replaceAll("_", " ")}</p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className={uiState === "published" ? "text-xs font-semibold text-brand-blue" : blocked || uiState === "unavailable" ? "text-xs font-semibold text-amber-500" : "text-xs text-muted"}>
                  {PUBLISHING_STATE_LABEL[uiState]}
                </span>
                {requests.some((request) => request.titleId === title.id) && statusKnown && !published ? (
                  <span className="text-xs font-semibold text-accent">OWNER REQUESTED PUBLISH</span>
                ) : null}
                {!statusKnown ? (
                  <>
                    <Button type="button" size="sm" disabled title="Publication status must load before publishing">
                      {uiState === "checking" ? "Checking status…" : "Publish unavailable"}
                    </Button>
                    {uiState === "unavailable" && onRetryPublicationStatus ? (
                      <Button type="button" size="sm" variant="outline" onClick={onRetryPublicationStatus}>
                        Retry status check
                      </Button>
                    ) : null}
                  </>
                ) : published ? (
                  <>
                    <a className="text-xs font-semibold text-accent hover:underline" href={"https://crayonsloop.in/title/" + title.slug} target="_blank" rel="noreferrer">
                      View on Loop
                    </a>
                    <span className="text-xs font-semibold text-emerald-500">Rent ₹99</span>
                    <Button type="button" size="sm" variant="outline" disabled={runningId !== null} onClick={() => void unpublish(title.id)}>
                      {runningId === title.id ? "Unpublishing…" : "Unpublish"}
                    </Button>
                  </>
                ) : blocked ? (
                  <Button type="button" size="sm" disabled={runningId !== null} onClick={() => void run(title.id)}>
                    {runningId === title.id ? "Checking gates…" : "Re-check gates"}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    disabled={runningId !== null}
                    onClick={() => void run(title.id)}
                  >
                    {runningId === title.id ? "Checking gates…" : "Publish to Loop"}
                  </Button>
                )}
                {requests.some((request) => request.titleId === title.id) && statusKnown && !published ? (
                  <button type="button" disabled={runningId !== null} onClick={() => void rejectRequest(title.id)} className="text-xs font-semibold text-muted underline-offset-4 hover:text-fg hover:underline disabled:opacity-50">
                    Reject request
                  </button>
                ) : null}
              </div>
            </div>
            {statusKnown && gates ? (
              <div className="mt-2 space-y-2">
                {ownerAcceptedLegalPending(gates, published) ? (
                  <p className="inline-block rounded-full border border-amber-500/50 px-2 py-0.5 text-[11px] font-bold tracking-wide text-amber-600">
                    {OWNER_ACCEPTED_LEGAL_PENDING_LABEL}
                  </p>
                ) : null}
                <ul aria-label={"Release gates — " + title.name} className="grid gap-1 text-xs sm:grid-cols-2 lg:grid-cols-3">
                  {releaseGateRows(gates).map((gate) => (
                    <li key={gate.key} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-elevated/50 px-2 py-1">
                      <span className="text-muted">{gate.label}</span>
                      <span className={gate.passed ? "font-semibold text-emerald-500" : "font-semibold text-amber-500"}>
                        {gate.passed ? "✓ " : ""}{gate.stateLabel}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {published ? null : <MetadataPreview title={title} readiness={readiness} />}
            {blocked ? (
              <>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted">
                  {blockerReasons.map((reason) => <li key={reason}>{reason}</li>)}
                </ul>
                <p className="mt-2 text-xs text-muted">
                  To clear a rights-grant block:{" "}
                  <a className="font-semibold text-accent hover:underline" href={"/title/" + title.id}>
                    open this film's Business desk
                  </a>{" "}
                  → create the draft rights grant → owner accepts in their dashboard → independent Legal Reviewer assesses the executed agreement and chain of title → Super Admin gives final authorization (grant becomes VALID) → re-check gates.
                </p>
              </>
            ) : null}
            {result?.eligible && result.request && result.confirming && statusKnown && !published ? (
              <div className="mt-3 space-y-3 rounded-xl border border-line bg-elevated/50 p-3">
                <p className="text-sm font-semibold">Confirm Loop publication — {title.name}</p>
                <dl className="grid gap-1 text-xs text-muted sm:grid-cols-2">
                  <div>Territories: {result.request.territories.join(", ")}</div>
                  <div>Languages: {result.request.languages.join(", ")}</div>
                  <div>Model: {result.request.exploitationModels.join(", ")} · TVOD</div>
                  <div>Window: {result.request.windowStart.slice(0, 10)} → {result.request.windowEnd.slice(0, 10)}</div>
                </dl>
                <label className="flex items-start gap-2 text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={Boolean(result.rightsConfirmed)}
                    onChange={(event) => setResults((current) => ({
                      ...current,
                      [title.id]: { ...current[title.id], rightsConfirmed: event.target.checked },
                    }))}
                  />
                  <span>Rights clearance for Loop/TVOD is on file for this film and window.</span>
                </label>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" disabled={runningId !== null || !result.rightsConfirmed} onClick={() => void authorize(title.id)}>
                    {runningId === title.id ? "Publishing…" : "Confirm publish to Loop"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={runningId !== null}
                    onClick={() => setResults((current) => ({
                      ...current,
                      [title.id]: { ...current[title.id], confirming: false },
                    }))}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        );
        };
        return (<>
          {activeTitles.map(renderTitle)}
          <DoneCollapse count={publishedTitles.length} label="published on Loop">
            {publishedTitles.map(renderTitle)}
          </DoneCollapse>
        </>);
      })()}
      {!titles.length ? <p className="text-sm text-muted">No production titles returned, so there is nothing to publish yet.</p> : null}
      {requestError ? <p role="alert" className="text-xs text-accent">{requestError}</p> : null}
    </section>
  );
}

export function OwnerWorkflow({ titles }: { titles: BridgeTitle[] }) {
  const queryClient = useQueryClient();
  const ownersQ = useQuery({ queryKey: ["title-owner-status"], queryFn: () => withTimeout(() => listTitleOwnerStatus()), retry: false, staleTime: 30_000 });
  const [forms, setForms] = useState<Record<string, { email: string; name: string; company: string }>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function assign(title: BridgeTitle, resend = false) {
    const form = forms[title.id] ?? { email: "", name: "", company: "" };
    const status = ownersQ.data?.titles.find((item) => item.titleId === title.id);
    const email = (form.email || status?.pendingEmail || status?.ownerEmail || "").trim();
    const name = (form.name || status?.pendingName || status?.ownerName || "").trim();
    if (!email || !name) { setError("Owner email and name are required for " + title.name); return; }
    setBusyId(title.id); setError(null); setMessage(null);
    try {
      const result = await assignTitleOwner({ data: { titleId: title.id, email, name, company: form.company.trim() || status?.ownerCompany || undefined, resend } });
      setMessage(result.status === "assigned"
        ? title.name + " assigned to " + email + " — owner can sign in and open the film in their dashboard."
        : "Invite sent to " + email + " for " + title.name + " — film appears in their dashboard after signup with that email.");
      await queryClient.invalidateQueries({ queryKey: ["title-owner-status"] });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Owner assignment failed");
    } finally { setBusyId(null); }
  }

  return (
    <section className="space-y-3 rounded-2xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Cinema Owners</h3>
        <span className="text-[11px] text-muted">Assign each film to its owner account; owners cannot publish or validate rights themselves</span>
      </div>
      {titles.map((title) => {
        const status = ownersQ.data?.titles.find((item) => item.titleId === title.id);
        const form = forms[title.id] ?? { email: status?.pendingEmail ?? status?.ownerEmail ?? "", name: status?.pendingName ?? status?.ownerName ?? "", company: status?.ownerCompany ?? "" };
        const set = (patch: Partial<typeof form>) => setForms((current) => ({ ...current, [title.id]: { ...form, ...patch } }));
        // A stored owner UUID is not proof that a usable Bridge account exists.
        // listTitleOwnerStatus left-joins bridge_profiles; a missing email means
        // the referenced account cannot be verified and must not hide recovery UI.
        const ownerRecordPresent = Boolean(status?.ownerUserId);
        const ownerAccountExists = ownerRecordPresent && Boolean(status?.ownerEmail);
        const ownerAssigned = ownerAccountExists;
        const ownerVerified = ownerAssigned && Boolean(status?.emailVerified);
        const licenceStatus = (status?.licenceStatus ?? "").toUpperCase();
        const ownerAccepted = ["OWNER_ACCEPTED", "ACCEPTED", "SIGNED"].includes(licenceStatus);
        const legalApproved = ["APPROVED", "AUTHORIZED"].includes(licenceStatus);
        // Pending invitations remain resendable even if an orphaned owner UUID exists.
        const invitePending = Boolean(status?.pendingEmail);
        const ownerRecordUnresolved = ownerRecordPresent && !ownerAccountExists;
        const assignmentComplete = ownerAssigned || ownerAccepted || legalApproved;
        // Fail closed: never offer Resend while status is loading/unavailable
        // (stale pendingEmail may remain) or once assignment is complete.
        const canResendInvite = invitePending && !ownersQ.isPending && !ownersQ.isError && !assignmentComplete;
        if (assignmentComplete && !ownersQ.isPending && !ownersQ.isError) {
          return (
            <details key={title.id} className="group border-t border-line pt-3">
              <summary className="cursor-pointer list-none text-sm text-muted underline-offset-4 hover:text-fg hover:underline [&::-webkit-details-marker]:hidden">
                ✓ <span className="font-semibold text-fg">{title.name}</span> — owner assignment complete
                {ownerAccepted ? <span className="font-bold text-amber-600"> · {OWNER_ACCEPTED_LEGAL_PENDING_LABEL}</span> : null}
                {status?.ownerName ? ` · ${status.ownerName}` : ""} — <span className="group-open:hidden">show</span><span className="hidden group-open:inline">hide</span>
              </summary>
              {ownerAccepted ? (
                <p className="mt-2 text-xs font-semibold text-amber-600">
                  {OWNER_ACCEPTED_LEGAL_PENDING_LABEL}. Rights-grant validity, artwork provenance, QC, playback and publication authorization remain separate gates.
                </p>
              ) : null}
              <p className="mt-2 text-xs text-muted">
                {status?.ownerEmail ? "Owner: " + (status.ownerName ?? "—") + " · " + status.ownerEmail + (status.ownerCompany ? " · " + status.ownerCompany : "") : "Owner acceptance recorded"}
                {status?.licenceStatus ? " · Licence: " + status.licenceStatus.replaceAll("_", " ") : ""}
                {" · "}{ownerVerified
                  ? "Owner account verified. No further owner action required."
                  : ownerAccepted
                    ? "Owner acceptance is already recorded. No new invitation or acceptance request is needed."
                    : "Owner account is already assigned. Email verification is still pending; do not create another assignment."}
              </p>
            </details>
          );
        }
        return (
          <div key={title.id} className="space-y-2 border-t border-line pt-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{title.name}</p>
                <p className="text-xs text-muted">
                  {status?.ownerEmail
                    ? "Owner: " + (status.ownerName ?? "—") + " · " + status.ownerEmail + (status.ownerCompany ? " · " + status.ownerCompany : "")
                    : invitePending
                      ? "Invite pending: " + (status?.pendingName ?? "—") + " · " + status?.pendingEmail
                      : ownerAccepted
                        ? "Owner acceptance recorded"
                        : ownerRecordUnresolved
                          ? "Owner record has no matching Bridge account — assignment recovery is available"
                          : ownerAssigned
                            ? "Owner account assigned"
                            : "No owner account assigned yet"}
                  {status?.licenceStatus ? " · Licence: " + status.licenceStatus.replaceAll("_", " ") : ""}
                </p>
              </div>
              {canResendInvite ? (
                <Button type="button" size="sm" variant="outline" disabled={busyId !== null} onClick={() => void assign(title, true)}>
                  {busyId === title.id ? "Sending…" : "Resend invite"}
                </Button>
              ) : null}
            </div>
            {ownersQ.isPending ? (
              <p className="text-xs text-muted">Checking the existing owner record…</p>
            ) : ownersQ.isError ? (
              <p role="alert" className="text-xs text-amber-600">Owner status could not be checked. Assignment is paused to prevent duplicate invitations.</p>
            ) : assignmentComplete ? (
              <div className="space-y-1">
                <p className="text-xs font-medium text-emerald-600">
                  {ownerAccepted
                    ? "✓ Owner acceptance recorded."
                    : legalApproved
                      ? "✓ Bridge licence approval recorded."
                      : ownerVerified
                        ? "✓ Owner account verified — assignment complete."
                        : "Owner account is already assigned. Email verification is still pending; do not create another assignment."}
                </p>
                {ownerAccepted ? (
                  <p className="text-xs font-semibold text-amber-600">
                    OWNER ACCEPTED — LEGAL REVIEW PENDING. Rights-grant validity and publication authorization remain separate gates.
                  </p>
                ) : legalApproved ? (
                  <p className="text-xs text-muted">
                    Legal approval is recorded. Artwork provenance, QC and delivery gates must still pass before publication.
                  </p>
                ) : ownerVerified ? (
                  <p className="text-xs text-muted">
                    Owner assignment is complete; licence acceptance and Bridge legal approval are separate steps.
                  </p>
                ) : null}
              </div>
            ) : invitePending ? (
              <p className="text-xs text-muted">An invitation is already open. Resend it only if the owner did not receive it.</p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-4">
                <input className="rounded-lg border border-line bg-elevated/50 px-3 py-2 text-sm" placeholder="Owner email" value={form.email} onChange={(e) => set({ email: e.target.value })} />
                <input className="rounded-lg border border-line bg-elevated/50 px-3 py-2 text-sm" placeholder="Owner name" value={form.name} onChange={(e) => set({ name: e.target.value })} />
                <input className="rounded-lg border border-line bg-elevated/50 px-3 py-2 text-sm" placeholder="Company (optional)" value={form.company} onChange={(e) => set({ company: e.target.value })} />
                <Button type="button" size="sm" disabled={busyId !== null} onClick={() => void assign(title)}>
                  {busyId === title.id ? "Assigning…" : "Assign / Invite owner"}
                </Button>
              </div>
            )}
          </div>
        );
      })}
      {message ? <p className="text-xs text-emerald-500">{message}</p> : null}
      {error ? <p role="alert" className="text-xs text-accent">{error}</p> : null}
    </section>
  );
}

