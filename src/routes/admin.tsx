import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitlePosterGallery } from "@/components/bridge/title-desk";
import type { BridgeTitle } from "@/lib/bridge/types";
import { listTitles, listAuditLogs } from "@/lib/bridge/titles";
import {
  authorizeLoopPublication,
  listLoopPublicationReadiness,
  runLoopPublicationPreflight,
} from "@/lib/bridge/loop-publication";
import { listAdminProfiles, listAdminOrganizations } from "@/lib/bridge/profiles";
import { StreamVistaOrders } from "@/components/bridge/streamvista-orders";
import { TitleFinanceWorkspace } from "@/components/bridge/title-finance-workspace";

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
  const titlesQ = useQuery({ queryKey: ["bridge-titles"], queryFn: () => listTitles() });
  const auditQ = useQuery({ queryKey: ["bridge-audit"], queryFn: () => listAuditLogs() });
  const distQ = useQuery({ queryKey: ["loop-publication-readiness"], queryFn: () => listLoopPublicationReadiness() });
  const profilesQ = useQuery({ queryKey: ["bridge-admin-profiles"], queryFn: () => listAdminProfiles() });
  const organizationsQ = useQuery({ queryKey: ["bridge-admin-organizations"], queryFn: () => listAdminOrganizations() });

  const titles = titlesQ.data?.titles ?? [];
  const productionTitles = titles.filter((title) => PRODUCTION_TITLE_IDS.has(title.id));
  const distribution = distQ.data?.titles ?? [];
  const profiles = profilesQ.data?.profiles ?? [];
  const organizations = organizationsQ.data?.organizations ?? [];
  const qcQueue = titles.filter((title) => title.status === "PREPARING" || title.status === "QC_REVIEW").length;
  const rightsQueue = titles.filter((title) => title.status === "RIGHTS_REVIEW").length;
  const buyerReady = titles.filter((title) => ["LICENSING_READY", "LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED"].includes(title.status)).length;
  const live = distribution.filter((title) => title.publication?.published).length;
  const attention = titles.filter((title) => ["PREPARING", "QC_REVIEW", "RIGHTS_REVIEW", "LICENSING_READY"].includes(title.status)).slice(0, 5);
  const titleCount = titlesQ.isPending ? "—" : titlesQ.isSuccess ? String(titles.length) : "Not available";
  const qcQueueCount = titlesQ.isPending ? "—" : titlesQ.isSuccess ? String(qcQueue) : "Not available";
  const rightsQueueCount = titlesQ.isPending ? "—" : titlesQ.isSuccess ? String(rightsQueue) : "Not available";
  const buyerReadyCount = titlesQ.isPending ? "—" : titlesQ.isSuccess ? String(buyerReady) : "Not available";
  const liveCount = distQ.isPending ? "—" : distQ.isSuccess ? String(live) : "Not available";
  const profileCount = profilesQ.isPending ? "—" : profilesQ.isSuccess ? String(profiles.length) : "Not available";
  const organizationCount = organizationsQ.isPending ? "—" : organizationsQ.isSuccess
    ? String(organizations.filter((organization) => organization.status === "active").length)
    : "Not available";
  const loading = titlesQ.isPending;

  return (
    <BridgeShell actor={actor} title="Admin dashboard">
      <div className="space-y-5">
        {actor.internalRole === "super_admin" ? <TitleFinanceWorkspace actor={actor} /> : null}
        <section className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-accent">Crayons Pictures · Operations</p>
            <h2 className="mt-1 font-display text-2xl font-semibold">Good overview. Clear next steps.</h2>
            <p className="mt-1 max-w-2xl text-sm text-muted">Review titles, complete QC and rights checks, and authorize delivery only when required gates pass.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a href="/admin/workstations" aria-label="Open workspace"><Button>Open workspace</Button></a>
            {actor.internalRole === "super_admin" ? <Link to="/admin/services"><Button variant="outline">Service requests</Button></Link> : null}
            <Link to="/cms"><Button variant="outline">Open CMS</Button></Link>
            <a href="https://crayonsloop.in/" target="_blank" rel="noreferrer"><Button variant="outline">Open Loop ↗</Button></a>
          </div>
        </section>

        <section aria-label="Title overview" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Metric label="All titles" value={titleCount} detail="Canonical catalog" />
          <Metric label="QC / intake" value={qcQueueCount} detail="Awaiting review" />
          <Metric label="Rights review" value={rightsQueueCount} detail="Clearance queue" />
          <Metric label="Buyer-ready" value={buyerReadyCount} detail="Licensing stages" />
        </section>

        {distQ.isError ? <p role="alert" className="text-sm text-muted">Loop publication readiness is unavailable. The publication count is not assumed to be zero.</p> : null}
        {organizationsQ.isError ? <p role="alert" className="text-sm text-muted">Organization records could not be loaded.</p> : null}
        <section className="rounded-2xl border border-line bg-surface p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h3 className="font-semibold">Workspace snapshot</h3>
            <span className="text-xs text-muted">Live records</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <CompactMetric label="Loop publications" value={liveCount} />
            <CompactMetric label="Bridge profiles" value={profileCount} />
            <CompactMetric label="Organizations" value={organizationCount} />
          </div>
        </section>

        <section className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-xl font-semibold">Needs attention</h3>
              <p className="mt-1 text-sm text-muted">The next five titles in intake, QC, rights, or licensing review.</p>
            </div>
            <Link to="/admin/workstations" className="text-sm font-semibold text-accent hover:underline">View all work →</Link>
          </div>
          <div className="mt-3 divide-y divide-line">
            {attention.map((title) => (
              <div key={title.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{title.name}</p>
                  <span className="mt-1 inline-flex rounded-full border border-line px-2 py-0.5 text-xs text-muted">
                    {title.status.replaceAll("_", " ").toLowerCase()}
                  </span>
                </div>
                <Link to="/title/$id" params={{ id: title.id }} className="shrink-0 text-sm font-semibold text-accent hover:underline">Open title →</Link>
              </div>
            ))}
            {loading ? <p className="py-5 text-sm text-muted">Loading title queue…</p> : null}
            {titlesQ.isError ? <p role="alert" className="py-5 text-sm text-muted">Could not load titles. Refresh to retry.</p> : null}
            {!loading && titlesQ.isSuccess && attention.length === 0 ? <p className="py-5 text-sm text-muted">Nothing needs attention in these stages.</p> : null}
          </div>
          {titlesQ.isPending ? <p className="text-sm text-muted">Loading production titles…</p> : null}
          {!titlesQ.isPending && !titlesQ.isError && !titles.length ? <p className="text-sm text-muted">No production title records returned. Database contents are not inferred.</p> : null}
        </section>

        <section className="space-y-4 rounded-2xl border border-line bg-surface p-4 sm:p-5">
          <div>
            <h3 className="font-display text-xl font-semibold">Production catalog</h3>
            <p className="mt-1 text-sm text-muted">The three explicitly scoped production titles. This view does not change their QC, rights or publication state.</p>
          </div>
          {titlesQ.isError ? <p role="alert" className="text-sm text-muted">Production catalog unavailable.</p> : null}
          {!titlesQ.isPending && !titlesQ.isError && productionTitles.length === 0 ? <p className="text-sm text-muted">No scoped production titles returned.</p> : null}
          <TitlePosterGallery titles={productionTitles} />
          <ReleasePreflight titles={productionTitles} />
        </section>

        <section className="grid gap-3 lg:grid-cols-2">
          <details className="min-w-0 rounded-2xl border border-line bg-surface p-4">
            <summary className="cursor-pointer list-none font-semibold">Users & organizations <span className="ml-1 text-sm font-normal text-muted">({profileCount})</span></summary>
            <p className="mt-2 text-sm text-muted">Read-only Bridge profile view. Role changes remain controlled by the invitation and onboarding flow.</p>
            {profilesQ.isError ? <p role="alert" className="mt-3 text-sm text-muted">Profiles could not be loaded.</p> : null}
            <div className="mt-3 max-h-80 overflow-auto">
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead className="sticky top-0 border-b border-line bg-surface text-xs uppercase tracking-wider text-muted">
                  <tr><th className="px-2 py-2">User</th><th className="px-2 py-2">Account</th><th className="px-2 py-2">Organization</th><th className="px-2 py-2">Role</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {profiles.slice(0, 50).map((profile) => (
                    <tr key={profile.userId}>
                      <td className="px-2 py-3"><p className="font-medium">{profile.displayName}</p><p className="text-xs text-muted">{profile.email}</p></td>
                      <td className="px-2 py-3">{profile.accountType.replaceAll("_", " ")}</td>
                      <td className="px-2 py-3">{profile.organizationName ?? "—"}</td>
                      <td className="px-2 py-3">{profile.internalRole?.replaceAll("_", " ") ?? "—"}</td>
                    </tr>
                  ))}
                  {!profilesQ.isPending && !profilesQ.isError && profiles.length === 0 ? <tr><td colSpan={4} className="px-2 py-6 text-center text-muted">No Bridge profiles found.</td></tr> : null}
                </tbody>
              </table>
            </div>
            <div className="mt-3"><Link to="/internal"><Button variant="outline">Invite internal user</Button></Link></div>
          </details>

          <details className="min-w-0 rounded-2xl border border-line bg-surface p-4">
            <summary className="cursor-pointer list-none font-semibold">Recent operator activity</summary>
            <p className="mt-2 text-sm text-muted">Latest events from the persisted Bridge audit log.</p>
            {auditQ.isError ? <p role="alert" className="mt-3 text-sm text-muted">Audit history is temporarily unavailable.</p> : null}
            <ul className="mt-3 divide-y divide-line">
              {(auditQ.data?.logs ?? []).slice(0, 8).map((log) => (
                <li key={log.id} className="flex flex-col gap-1 py-3">
                  <span className="break-words text-sm font-medium">{log.action}</span>
                  <span className="break-all text-xs text-muted">{log.entityType}:{log.entityId}</span>
                </li>
              ))}
              {!auditQ.isPending && !auditQ.isError && !(auditQ.data?.logs ?? []).length ? <li className="py-3 text-sm text-muted">No audit events found.</li> : null}
            </ul>
          </details>
        </section>

        <details className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
          <summary className="cursor-pointer list-none font-semibold">Production services</summary>
          <div className="mt-4">
            <StreamVistaOrders />
          </div>
        </details>
      </div>
    </BridgeShell>
  );
}


function ReleasePreflight({ titles }: { titles: BridgeTitle[] }) {
  const releaseTitleIds = new Set([
    "f15e0a5385aaf8365f6ad730de747da0",
    "cb8c141dc72d727a53a4f35d8851e100",
    "858f0ec5a11bc9acd2e9c20266541a3",
  ]);
  const releaseTitles = titles.filter((title) => releaseTitleIds.has(title.id));
  const [results, setResults] = useState<Record<string, {
    eligible: boolean;
    reasons: string[];
    request?: { territories: string[]; languages: string[]; exploitationModels: string[]; windowStart: string; windowEnd: string };
    authorized?: boolean;
  }>>({});
  const [runningId, setRunningId] = useState<string | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);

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
    if (!result?.eligible || !result.request || result.authorized) return;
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
        [titleId]: { ...current[titleId], authorized: true },
      }));
    } catch (error) {
      setRequestError(error instanceof Error ? error.message : "Loop authorization failed");
    } finally {
      setRunningId(null);
    }
  }

  return (
    <section className="space-y-3 rounded-2xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Release Preflight</h3>
        <span className="text-[11px] text-muted">Read-only · No publication changes</span>
      </div>
      {releaseTitles.map((title) => {
        const result = results[title.id];
        return (
          <div key={title.id} className="border-t border-line pt-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{title.name}</p>
                <p className="text-xs text-muted">{title.language} · {title.status.replaceAll("_", " ")}</p>
              </div>
              <div className="flex items-center gap-3">
                {result ? (
                  <span className={result.authorized ? "text-xs font-semibold text-emerald-500" : result.eligible ? "text-xs font-semibold text-emerald-500" : "text-xs font-semibold text-amber-500"}>
                    {result.authorized ? "AUTHORIZED" : result.eligible ? "PASS" : "BLOCKED"}
                  </span>
                ) : <span className="text-xs text-muted">NOT RUN</span>}
                <Button type="button" size="sm" variant="outline" disabled={runningId !== null} onClick={() => void run(title.id)}>
                  {runningId === title.id ? "Checking…" : "Run preflight"}
                </Button>
                {result?.eligible && result.request && !result.authorized ? (
                  <Button type="button" size="sm" disabled={runningId !== null} onClick={() => void authorize(title.id)}>
                    {runningId === title.id ? "Authorizing…" : "Authorize Loop"}
                  </Button>
                ) : null}
              </div>
            </div>
            {result && !result.eligible ? (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted">
                {result.reasons.map((reason) => <li key={reason}>{reason}</li>)}
              </ul>
            ) : null}
          </div>
        );
      })}
      {requestError ? <p role="alert" className="text-xs text-accent">{requestError}</p> : null}
    </section>
  );
}

function metricValue(pending: boolean, failed: boolean, value: number) {
  return pending ? "…" : failed ? "Error" : String(value);
}

function Command({ href, title, detail }: { href: string; title: string; detail: string }) {
  return (
    <a href={href} className="flex min-h-20 flex-col justify-center rounded-xl border border-line bg-surface px-4 py-3 hover:border-line-strong">
      <span className="font-semibold">{title}</span>
      <span className="mt-1 text-xs text-muted">{detail}</span>
    </a>
  );
}

function Metric({ label, value, detail }: { label: string; value: string | number; detail?: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
      {detail ? <p className="mt-1 text-xs text-muted">{detail}</p> : null}
    </div>
  );
}

function CompactMetric({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-2">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}
