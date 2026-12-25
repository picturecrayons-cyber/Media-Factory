import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ActorBadge, FilmStepper } from "@/components/bridge/ia-clarity";
import { filmFlowSteps, filmWaitingOn } from "@/lib/bridge/ia-clarity";
import { getLoopPublishDeskState } from "@/lib/bridge/publish-gates";
import { assignTitleOwner, listTitleOwnerStatus } from "@/lib/bridge/owner-assignment";
import { listTitles } from "@/lib/bridge/titles";
import { authorizeLoopPublication, includePublishedTitleInPlan, listLoopPublicationReadiness, listLoopPublishRequests, rejectLoopPublishRequest, runLoopPublicationPreflight, suspendLoopPublication } from "@/lib/bridge/loop-publication";
import type { BridgeTitle } from "@/lib/bridge/types";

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
export function useProductionFilms() {
  const titlesQ = useQuery({ queryKey: ["bridge-titles"], queryFn: () => withTimeout(() => listTitles()), retry: false, staleTime: 30_000 });
  const publicationsQ = useQuery({ queryKey: ["loop-publication-readiness"], queryFn: () => withTimeout(() => listLoopPublicationReadiness()), retry: false, staleTime: 30_000 });
  const requestsQ = useQuery({ queryKey: ["loop-publish-requests"], queryFn: () => withTimeout(() => listLoopPublishRequests()), retry: false, staleTime: 30_000 });
  const ownersQ = useQuery({ queryKey: ["title-owner-status"], queryFn: () => withTimeout(() => listTitleOwnerStatus()), retry: false, staleTime: 30_000 });
  const titles = (titlesQ.data?.titles ?? []).filter((t) => PRODUCTION_TITLE_IDS.has(t.id));
  const publications = (publicationsQ.data?.titles ?? []).filter((i) => PRODUCTION_TITLE_IDS.has(i.id));
  return { titlesQ, publicationsQ, requestsQ, ownersQ, titles, publications,
    requests: requestsQ.data?.requests ?? [], owners: ownersQ.data?.titles ?? [] };
}

/** Active work stays in the queue; published films move to a compact completed list. */
export function FilmFlowList() {
  const { titles, publications, owners, titlesQ } = useProductionFilms();
  const queryClient = useQueryClient();
  const [unpublishingId, setUnpublishingId] = useState<string | null>(null);
  const [unpublishError, setUnpublishError] = useState<string | null>(null);
  const [unpublishMessage, setUnpublishMessage] = useState<string | null>(null);

  async function unpublishFromPublishedList(title: BridgeTitle) {
    if (!window.confirm(`Unpublish "${title.name}" from Crayons Loop? The Bridge film, files, licence and audit history will be kept.`)) return;
    setUnpublishingId(title.id);
    setUnpublishError(null);
    setUnpublishMessage(null);
    try {
      await suspendLoopPublication({ data: { bridgeTitleId: title.id, reason: "Super Admin unpublish from Published on Loop list" } });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["loop-publication-readiness"] }),
        queryClient.invalidateQueries({ queryKey: ["bridge-titles"] }),
      ]);
      setUnpublishMessage(`${title.name} was unpublished from Loop.`);
    } catch (error) {
      setUnpublishError(error instanceof Error ? error.message : "Could not unpublish this film from Loop.");
    } finally {
      setUnpublishingId(null);
    }
  }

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
        <details open className="border-t border-line pt-3">
          <summary className="cursor-pointer text-sm font-semibold">Published on Loop ({publishedTitles.length})</summary>
          <ul className="mt-2 space-y-2">
            {publishedTitles.map((title) => (
              <li key={title.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <a href={"/title/" + title.id} className="font-medium hover:underline">{title.name}</a>
                <div className="flex flex-wrap items-center gap-2">
                  <a className="text-xs font-semibold text-accent hover:underline" href={"https://crayonsloop.in/title/" + title.slug} target="_blank" rel="noreferrer">View on Loop</a>
                  <Button type="button" size="sm" variant="outline" disabled={unpublishingId !== null} onClick={() => void unpublishFromPublishedList(title)}>
                    {unpublishingId === title.id ? "Unpublishing…" : "Unpublish from Loop"}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {unpublishMessage ? <p role="status" className="text-xs font-semibold text-emerald-600">{unpublishMessage}</p> : null}
      {unpublishError ? <p role="alert" className="text-xs font-semibold text-accent">{unpublishError}</p> : null}
    </section>
  );
}

type PublicationReadinessItem = {
  id: string;
  slug: string;
  ready: boolean;
  blockers: string[];
  publication: {
    authorizationStatus: string;
    published: boolean;
    listed: boolean;
    exploitationModels?: string[];
    includedWithPlan?: boolean;
  } | null;
};

type PublishRequestItem = { titleId: string; titleName: string; requestedAt: string | null; note: string | null };

export function ReleasePreflight({ titles, publications, requests }: { titles: BridgeTitle[]; publications: PublicationReadinessItem[]; requests: PublishRequestItem[] }) {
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
  const [planConfirm, setPlanConfirm] = useState<Record<string, boolean>>({});
  const [planMessage, setPlanMessage] = useState<string | null>(null);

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

  async function includeInPlan(titleId: string) {
    if (!planConfirm[titleId]) return;
    setRunningId(titleId);
    setRequestError(null);
    setPlanMessage(null);
    try {
      await includePublishedTitleInPlan({ data: { bridgeTitleId: titleId, ownerApprovalConfirmed: true } });
      setPlanMessage("Included with Loop plan ✓ — plan members can watch; ₹99 rental stays for others.");
      await refreshPublicationState();
    } catch (error) {
      setRequestError(error instanceof Error ? error.message : "Plan inclusion failed");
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
      {titles.map((title) => {
        const result = results[title.id];
        const readiness = publications.find((item) => item.id === title.id);
        const published = Boolean(readiness?.publication?.published) || Boolean(result?.authorized);
        const deskState = getLoopPublishDeskState({
          published,
          preflightChecked: Boolean(result),
          preflightEligible: Boolean(result?.eligible),
          readinessReady: Boolean(readiness?.ready),
        });
        const blocked = deskState.status === "BLOCKED";
        const gateReasons = result?.reasons ?? readiness?.blockers ?? [];
        return (
          <div key={title.id} className="border-t border-line pt-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{title.name}</p>
                <p className="text-xs text-muted">{title.language} · {title.status.replaceAll("_", " ")}</p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className={published ? "text-xs font-semibold text-brand-blue" : blocked ? "text-xs font-semibold text-amber-500" : "text-xs text-muted"}>
                  {deskState.status}
                </span>
                {requests.some((request) => request.titleId === title.id) && !published ? (
                  <span className="text-xs font-semibold text-accent">OWNER REQUESTED PUBLISH</span>
                ) : null}
                {published ? (
                  <>
                    <a className="text-xs font-semibold text-accent hover:underline" href={"https://crayonsloop.in/title/" + title.slug} target="_blank" rel="noreferrer">
                      View on Loop
                    </a>
                    {readiness?.publication?.includedWithPlan ? (
                      <span className="text-xs font-semibold text-emerald-500">Included with plan ✓ · Rent ₹99</span>
                    ) : (
                      <Button type="button" size="sm" disabled={runningId !== null} onClick={() => setPlanConfirm((c) => ({ ...c, [title.id]: c[title.id] ?? false }))}>
                        Include in plan
                      </Button>
                    )}
                    <Button type="button" size="sm" variant="outline" disabled={runningId !== null} onClick={() => void unpublish(title.id)}>
                      {runningId === title.id ? "Unpublishing…" : "Unpublish"}
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    disabled={runningId !== null}
                    title={gateReasons.length ? gateReasons.join(" ") : "Check all release gates before publication."}
                    onClick={() => void run(title.id)}
                  >
                    {runningId === title.id ? "Checking gates…" : deskState.actionLabel}
                  </Button>
                )}
                {published && !readiness?.publication?.includedWithPlan && title.id in planConfirm ? (
              <div className="mt-3 space-y-3 rounded-xl border border-line bg-elevated/50 p-3">
                <p className="text-sm font-semibold">Include {title.name} with Loop plans?</p>
                <p className="text-xs text-muted">Plan members watch included (SVOD). Viewers without a plan still rent for ₹99 / 48 hours. Same licence window, territory, language and 80:20 split.</p>
                <label className="flex items-start gap-2 text-xs text-muted">
                  <input type="checkbox" checked={Boolean(planConfirm[title.id])}
                    onChange={(event) => setPlanConfirm((c) => ({ ...c, [title.id]: event.target.checked }))} />
                  <span>Rights owner has approved adding SVOD plan inclusion for this film on Crayons Loop.</span>
                </label>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" disabled={runningId !== null || !planConfirm[title.id]} onClick={() => void includeInPlan(title.id)}>
                    {runningId === title.id ? "Including…" : "Confirm — include in plan"}
                  </Button>
                  <Button type="button" size="sm" variant="outline" disabled={runningId !== null}
                    onClick={() => setPlanConfirm((c) => { const n = { ...c }; delete n[title.id]; return n; })}>Cancel</Button>
                </div>
              </div>
            ) : null}

                {requests.some((request) => request.titleId === title.id) && !published ? (
                  <Button type="button" size="sm" variant="outline" disabled={runningId !== null} onClick={() => void rejectRequest(title.id)}>
                    Reject request
                  </Button>
                ) : null}
              </div>
            </div>
            {blocked ? (
              <>
                {gateReasons.length ? (
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted">
                    {gateReasons.map((reason) => <li key={reason}>{reason}</li>)}
                  </ul>
                ) : null}
                <p className="mt-2 text-xs text-muted">
                  Open this film's workspace and complete the specific Bridge, Legal or QC items listed above.
                  Then return here and re-check the release gates.
                </p>
              </>
            ) : null}
            {deskState.canAuthorize && result?.request && result.confirming && !published ? (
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
      })}
      {!titles.length ? <p className="text-sm text-muted">No production titles returned, so there is nothing to publish yet.</p> : null}
      {planMessage ? <p className="text-xs font-semibold text-emerald-500">{planMessage}</p> : null}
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
        const ownerAccepted = ["OWNER_ACCEPTED", "ACCEPTED", "SIGNED", "VALID", "APPROVED", "AUTHORIZED", "ACTIVE"].includes((status?.licenceStatus ?? "").toUpperCase());
        // Pending invitations remain resendable even if an orphaned owner UUID exists.
        const invitePending = Boolean(status?.pendingEmail);
        const ownerRecordUnresolved = ownerRecordPresent && !ownerAccountExists;
        const assignmentComplete = ownerAssigned || ownerAccepted;
        // Fail closed: never offer Resend while status is loading/unavailable
        // (stale pendingEmail may remain) or once assignment is complete.
        const canResendInvite = invitePending && !ownersQ.isPending && !ownersQ.isError && !assignmentComplete;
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
              <p className="text-xs font-medium text-emerald-600">
                {ownerVerified
                  ? "✓ Owner account verified — assignment complete. No further owner action required."
                  : ownerAccepted
                    ? "✓ Owner acceptance is already recorded. No new invitation or acceptance request is needed."
                    : "Owner account is already assigned. Email verification is still pending; do not create another assignment."}
              </p>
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

