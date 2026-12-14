import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitlePosterGallery } from "@/components/bridge/title-desk";
import { listTitles, listTitleOnBridgeMarketplace } from "@/lib/bridge/titles";
import { authorizeLoopPublication, listLoopPublicationReadiness, runLoopPublicationPreflight } from "@/lib/bridge/loop-publication";
import type { BridgeTitle } from "@/lib/bridge/types";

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
            <Command href="/admin/workstations" title="Submissions & Reviews" detail="Finished Film · Story / Concept · QC · Rights" />
            <Command href="/workspace" title="Production Titles" detail="Three production records" />
            <Command href="/cms?tab=ingest" title="Direct Ingest / Create Title" detail="Create canonical title · Upload masters" />
            <Command href="/cms?tab=licensing" title="Licensing Desk" detail="Rights · Agreements · Commercial terms" />
            <Command href="/cms?tab=publishing" title="Publishing Desk" detail="Bridge authorization → Loop delivery" />
            <Command href="/internal" title="Users & Access" detail="Internal users · Roles · Permissions" />
            <Command href="/admin-cms" title="Website CMS" detail="Public website content" />
          </div>
        </section>

        <ReleasePreflight titles={titles} />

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


function ReleasePreflight({ titles }: { titles: BridgeTitle[] }) {
  const releaseTitleIds = new Set([
    "f15e0a5385aaf8365f6ad730de747da0",
    "cb8c141dc72d727a53a4f35d8851e100",
    "858f0ec5a11bc9acd2e9c20266541a3a",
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
  const queryClient = useQueryClient();
  const [marketplaceResults, setMarketplaceResults] = useState<Record<string, {
    listed: boolean;
    blockers: string[];
  }>>({});
  const [marketplaceRunningId, setMarketplaceRunningId] = useState<string | null>(null);
  const [marketplaceError, setMarketplaceError] = useState<string | null>(null);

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

  async function listMarketplace(titleId: string) {
    setMarketplaceRunningId(titleId);
    setMarketplaceError(null);
    try {
      const result = await listTitleOnBridgeMarketplace({ data: { titleId } });
      setMarketplaceResults((current) => ({
        ...current,
        [titleId]: { listed: result.listed, blockers: result.blockers },
      }));
      if (result.listed) {
        await queryClient.invalidateQueries({ queryKey: ["bridge-titles"] });
      }
    } catch (error) {
      setMarketplaceError(error instanceof Error ? error.message : "Marketplace listing failed");
    } finally {
      setMarketplaceRunningId(null);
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
                {title.status === "LIVE_FOR_BUYERS" ? (
                  <span className="text-xs font-semibold text-emerald-500">MARKETPLACE LISTED</span>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={marketplaceRunningId !== null || title.status !== "LICENSING_READY"}
                    onClick={() => void listMarketplace(title.id)}
                  >
                    {marketplaceRunningId === title.id
                      ? "Listing…"
                      : title.status === "LICENSING_READY"
                        ? "List on Bridge marketplace"
                        : "Marketplace blocked · rights review"}
                  </Button>
                )}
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
            {marketplaceResults[title.id]?.blockers.length ? (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted">
                {marketplaceResults[title.id].blockers.map((reason) => <li key={reason}>{reason}</li>)}
              </ul>
            ) : null}
          </div>
        );
      })}
      {requestError ? <p role="alert" className="text-xs text-accent">{requestError}</p> : null}
      {marketplaceError ? <p role="alert" className="text-xs text-accent">{marketplaceError}</p> : null}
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

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}
