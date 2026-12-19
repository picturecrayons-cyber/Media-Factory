import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitlePosterGallery } from "@/components/bridge/title-desk";
import { OrganizationVerificationQueue } from "@/components/bridge/organization-verification-queue";
import { InvitationsDesk } from "@/components/bridge/invitations-desk";
import { NextActionsPanel } from "@/components/bridge/next-actions";
import { IntelligentAutomationPanel } from "@/components/bridge/intelligent-automation-panel";
import { assignTitleOwner, listTitleOwnerStatus } from "@/lib/bridge/owner-assignment";
import { listTitles } from "@/lib/bridge/titles";
import { authorizeLoopPublication, listLoopPublicationReadiness, listLoopPublishRequests, rejectLoopPublishRequest, runLoopPublicationPreflight, suspendLoopPublication } from "@/lib/bridge/loop-publication";
import type { BridgeTitle } from "@/lib/bridge/types";
import { MigrationDeskPanel } from "@/components/bridge/migration-desk-panel";

export const Route = createFileRoute("/admin")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: AdminControlPlane,
});

const PRODUCTION_TITLE_IDS = new Set([
  "cb8c141dc72d727a53a4f35d8851e100",
  "f15e0a5385aaf8365f6ad730de747da0",
  "858f0ec5a11bc9acd2e9c20266541a3a",
]);

function AdminControlPlane() {
  return <RequireBridge allow="super_admin">{(actor) => <AdminBody actor={actor} />}</RequireBridge>;
}

function AdminBody({ actor }: { actor: any }) {
  const titlesQ = useQuery({ queryKey: ["bridge-titles"], queryFn: () => listTitles(), retry: 1 });
  const publicationsQ = useQuery({ queryKey: ["loop-publication-readiness"], queryFn: () => listLoopPublicationReadiness(), retry: 1 });
  const requestsQ = useQuery({ queryKey: ["loop-publish-requests"], queryFn: () => listLoopPublishRequests(), retry: 1 });
  const titles = (titlesQ.data?.titles ?? []).filter((title) => PRODUCTION_TITLE_IDS.has(title.id));
  const publications = (publicationsQ.data?.titles ?? []).filter((item) => PRODUCTION_TITLE_IDS.has(item.id));
  const qcCount = titles.filter((title) => ["PREPARING", "QC_REVIEW"].includes(title.status)).length;
  const rightsCount = titles.filter((title) => title.status === "RIGHTS_REVIEW").length;
  const liveCount = publications.filter((item) => item.publication?.published).length;

  return (
    <BridgeShell actor={actor} title="Super Admin">
      <div className="space-y-6">
        <header>
          <p className="text-xs font-semibold uppercase tracking-wider text-accent">Crayons Bridge</p>
          <h2 className="mt-1 font-display text-2xl font-semibold">Super Admin</h2>
        </header>

        <NextActionsPanel
          titles={publications.map((item) => ({
            id: item.id,
            name: titles.find((t) => t.id === item.id)?.name ?? item.slug,
            status: titles.find((t) => t.id === item.id)?.status ?? "",
            ready: item.ready,
            published: Boolean(item.publication?.published),
            blockers: item.blockers,
          }))}
          publishRequests={requestsQ.data?.requests ?? []}
          parentLoading={titlesQ.isPending || publicationsQ.isPending || requestsQ.isPending}
          parentError={titlesQ.isError || publicationsQ.isError || requestsQ.isError}
        />

        <IntelligentAutomationPanel titles={titles} publications={publications} />

        <section aria-label="Production status" className="grid gap-3 sm:grid-cols-3">
          <Metric label="Production titles" value={metricValue(titlesQ.isPending, titlesQ.isError, titles.length)} />
          <Metric label="QC queue" value={metricValue(titlesQ.isPending, titlesQ.isError, qcCount)} />
          <Metric label="Rights review" value={metricValue(titlesQ.isPending, titlesQ.isError, rightsCount)} />
        </section>
        {titlesQ.isError ? <p role="alert" className="text-sm text-accent">Production title data unavailable. No empty catalog is assumed.</p> : null}
        {publicationsQ.isError ? <p role="alert" className="text-sm text-accent">Loop publication status unavailable. No publication state is assumed.</p> : null}

        <section className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Commands</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            <Command href="/admin/workstations" title="Submissions & Reviews" detail="Finished Film · Story / Concept · QC · Rights" badge={rightsCount ? rightsCount + " in rights review" : undefined} />
            <Command href="/workspace" title="Production Titles" detail="Title library — search, gallery, cleanup" badge={titles.length + " films"} />
            <Command href="/cms?tab=ingest" title="Direct Ingest / Create Title" detail="Create canonical title · Upload masters" />
            <Command href="/cms?tab=licensing" title="Licensing Desk" detail="Rights · Agreements · Commercial terms" badge={rightsCount ? rightsCount + " pending" : undefined} />
            <Command href="/cms?tab=publishing" title="Publishing Desk" detail="Bridge authorization → Loop delivery" badge={liveCount + " live on Loop"} />
            <Command href="/internal" title="Users & Access" detail="Internal users · Roles · Permissions" />
            <Command href="/admin-cms" title="Website CMS" detail="Public website content" />
            <Command href="/admin/enquiries" title="Business Enquiries" detail="Review, assign and track public leads" />
            <Command href="/admin/services" title="Service Readiness" detail="Verify active rates and fulfilment availability" />
          </div>
        </section>

        <div id="story-go-live"><MigrationDeskPanel /></div>

        <div id="organisation-verification"><OrganizationVerificationQueue />
        <InvitationsDesk /></div>
        <OwnerWorkflow titles={titles} />

        <ReleasePreflight titles={titles} publications={publications} requests={requestsQ.data?.requests ?? []} />

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Production Catalog</h3>
            <span className="text-xs text-muted">
              {publicationsQ.isPending ? "Loop status loading…" : publicationsQ.isError ? "Loop status unavailable" : liveCount + " published"}
            </span>
          </div>
          {titlesQ.isPending ? <p className="text-sm text-muted">Loading production titles…</p> : null}
          {!titlesQ.isPending && !titlesQ.isError && !titles.length ? <p className="text-sm text-muted">No production title records returned. Database contents are not inferred.</p> : null}
          <TitlePosterGallery titles={titles} />
        </section>
      </div>
    </BridgeShell>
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
  } | null;
};

type PublishRequestItem = { titleId: string; titleName: string; requestedAt: string | null; note: string | null };

function ReleasePreflight({ titles, publications, requests }: { titles: BridgeTitle[]; publications: PublicationReadinessItem[]; requests: PublishRequestItem[] }) {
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
      {titles.map((title) => {
        const result = results[title.id];
        const readiness = publications.find((item) => item.id === title.id);
        const published = Boolean(readiness?.publication?.published) || Boolean(result?.authorized);
        const blocked = Boolean(result && !result.eligible);
        return (
          <div key={title.id} className="border-t border-line pt-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{title.name}</p>
                <p className="text-xs text-muted">{title.language} · {title.status.replaceAll("_", " ")}</p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className={published ? "text-xs font-semibold text-emerald-500" : blocked ? "text-xs font-semibold text-amber-500" : "text-xs text-muted"}>
                  {published ? "PUBLISHED ON LOOP" : blocked ? "BLOCKED" : result?.eligible ? "READY TO PUBLISH" : "NOT PUBLISHED"}
                </span>
                {requests.some((request) => request.titleId === title.id) && !published ? (
                  <span className="text-xs font-semibold text-accent">OWNER REQUESTED PUBLISH</span>
                ) : null}
                {published ? (
                  <>
                    <a className="text-xs font-semibold text-accent hover:underline" href={"https://crayonsloop.in/title/" + title.slug} target="_blank" rel="noreferrer">
                      View on Loop
                    </a>
                    <Button type="button" size="sm" variant="outline" disabled={runningId !== null} onClick={() => void unpublish(title.id)}>
                      {runningId === title.id ? "Unpublishing…" : "Unpublish"}
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    disabled={runningId !== null || blocked}
                    title={blocked ? result?.reasons.join(" ") : undefined}
                    onClick={() => void run(title.id)}
                  >
                    {runningId === title.id ? "Checking gates…" : "Publish to Loop"}
                  </Button>
                )}
                {blocked ? (
                  <Button type="button" size="sm" variant="outline" disabled={runningId !== null} onClick={() => void run(title.id)}>
                    Re-check gates
                  </Button>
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
                <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted">
                  {result?.reasons.map((reason) => <li key={reason}>{reason}</li>)}
                </ul>
                <p className="mt-2 text-xs text-muted">
                  To clear a rights-grant block:{" "}
                  <a className="font-semibold text-accent hover:underline" href={"/title/" + title.id}>
                    open this film's Business desk
                  </a>{" "}
                  → create the draft rights grant → owner accepts in their dashboard → legal reviewer approves
                  (grant becomes VALID) → come back and Re-check gates.
                </p>
              </>
            ) : null}
            {result?.eligible && result.request && result.confirming && !published ? (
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
      {requestError ? <p role="alert" className="text-xs text-accent">{requestError}</p> : null}
    </section>
  );
}

function OwnerWorkflow({ titles }: { titles: BridgeTitle[] }) {
  const queryClient = useQueryClient();
  const ownersQ = useQuery({ queryKey: ["title-owner-status"], queryFn: () => listTitleOwnerStatus(), retry: 1 });
  const [forms, setForms] = useState<Record<string, { email: string; name: string; company: string }>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function assign(title: BridgeTitle, resend = false) {
    const status = ownersQ.data?.titles.find((item) => item.titleId === title.id);
    const form = forms[title.id] ?? { email: status?.ownerEmail ?? status?.pendingEmail ?? "", name: status?.ownerName ?? status?.pendingName ?? "", company: status?.ownerCompany ?? "" };
    const email = (form.email || status?.ownerEmail || status?.pendingEmail || "").trim();
    const name = (form.name || status?.ownerName || status?.pendingName || "").trim();
    if (!email || !name) { setError("Owner email and name are required for " + title.name); return; }
    setBusyId(title.id); setError(null); setMessage(null);
    try {
      const result = await assignTitleOwner({ data: { titleId: title.id, email, name, company: form.company.trim() || undefined, resend } });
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
        const form = forms[title.id] ?? { email: status?.ownerEmail ?? status?.pendingEmail ?? "", name: status?.ownerName ?? status?.pendingName ?? "", company: status?.ownerCompany ?? "" };
        const set = (patch: Partial<typeof form>) => setForms((current) => ({ ...current, [title.id]: { ...form, ...patch } }));
        return (
          <div key={title.id} className="space-y-2 border-t border-line pt-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold">{title.name}</p>
                <p className="text-xs text-muted">
                  {status?.ownerEmail
                    ? "Owner: " + (status.ownerName ?? "—") + " · " + status.ownerEmail + (status.ownerCompany ? " · " + status.ownerCompany : "") + (status.emailVerified ? " · verified" : " · unverified")
                    : "No owner account assigned yet"}
                  {status?.pendingEmail
                    ? " · Invite pending: " + (status.pendingName ?? "—") + " · " + status.pendingEmail
                    : ""}
                  {status?.licenceStatus ? " · Licence: " + status.licenceStatus.replaceAll("_", " ") : ""}
                </p>
              </div>
              {status?.pendingEmail ? (
                <Button type="button" size="sm" variant="outline" disabled={busyId !== null} onClick={() => void assign(title, true)}>
                  {busyId === title.id ? "Sending…" : "Resend invite"}
                </Button>
              ) : null}
            </div>
            <div className="grid gap-2 sm:grid-cols-4">
              <input className="rounded-lg border border-line bg-elevated/50 px-3 py-2 text-sm" placeholder="Owner email" value={form.email} onChange={(e) => set({ email: e.target.value })} />
              <input className="rounded-lg border border-line bg-elevated/50 px-3 py-2 text-sm" placeholder="Owner name" value={form.name} onChange={(e) => set({ name: e.target.value })} />
              <input className="rounded-lg border border-line bg-elevated/50 px-3 py-2 text-sm" placeholder="Company (optional)" value={form.company} onChange={(e) => set({ company: e.target.value })} />
              <Button type="button" size="sm" disabled={busyId !== null} onClick={() => void assign(title)}>
                {busyId === title.id ? "Assigning…" : "Assign / Invite owner"}
              </Button>
            </div>
          </div>
        );
      })}
      {message ? <p className="text-xs text-emerald-500">{message}</p> : null}
      {error ? <p role="alert" className="text-xs text-accent">{error}</p> : null}
    </section>
  );
}

function metricValue(pending: boolean, failed: boolean, value: number) {
  return pending ? "…" : failed ? "Error" : String(value);
}

function Command({ href, title, detail, badge }: { href: string; title: string; detail: string; badge?: string }) {
  return (
    <a href={href} aria-label={title + " — " + detail} className="group flex min-h-20 items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3 transition-colors hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-2 font-semibold">{title}{badge ? <span className="rounded-full border border-line px-2 py-0.5 text-[10px] font-semibold text-muted">{badge}</span> : null}</span>
        <span className="mt-1 block text-xs text-muted">{detail}</span>
      </span>
      <span aria-hidden="true" className="shrink-0 text-lg text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-accent">→</span>
    </a>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}
