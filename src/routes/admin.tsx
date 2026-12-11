import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitlePosterGallery } from "@/components/bridge/title-desk";
import { listTitles } from "@/lib/bridge/titles";
import { listLoopPublicationReadiness, runLoopPublicationPreflight } from "@/lib/bridge/loop-publication";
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
  const publicationsQ = useQuery({
    queryKey: ["loop-publication-readiness"],
    queryFn: () => listLoopPublicationReadiness(),
    retry: 1,
  });

  const titles = (titlesQ.data?.titles ?? []).filter((title) => PRODUCTION_TITLE_IDS.has(title.id));
  const publications = (publicationsQ.data?.titles ?? []).filter((item) => PRODUCTION_TITLE_IDS.has(item.id));
  const qcCount = titles.filter((title) => title.status === "QC_REVIEW").length;
  const rightsCount = titles.filter((title) => title.status === "RIGHTS_REVIEW").length;
  const liveCount = publications.filter((item) => item.publication?.published === true).length;

  return (
    <BridgeShell actor={actor} title="Founder Centre">
      <div className="space-y-7">
        <header className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-accent">Crayons Bridge</p>
              <h2 className="mt-1 font-display text-2xl font-semibold">Founder Centre</h2>
              <p className="mt-1 text-sm text-muted">Monitor title readiness, publication delivery and system exceptions.</p>
            </div>
            <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-600">
              PRODUCTION HOLD · NOT CERTIFIED
            </span>
          </div>
        </header>

        {String(import.meta.env.VITE_SUPABASE_URL || "").includes("jbymleftneggcgutlcqu") ? (
          <p role="note" className="rounded-xl border border-line bg-surface px-4 py-3 text-xs text-muted">
            Preview is connected to the Testing DB. Production title statuses, legal evidence and OCI asset records are not mirrored into this database.
          </p>
        ) : null}

        <section aria-label="Production status" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Metric label="Canonical titles" value={metricValue(titlesQ.isPending, titlesQ.isError, titles.length)} />
          <Metric label="Loop published" value={metricValue(publicationsQ.isPending, publicationsQ.isError, liveCount)} />
          <Metric label="QC pending" value={metricValue(titlesQ.isPending, titlesQ.isError, qcCount)} />
          <Metric label="Rights review" value={metricValue(titlesQ.isPending, titlesQ.isError, rightsCount)} />
        </section>

        {titlesQ.isError ? (
          <p role="alert" className="text-sm text-accent">Bridge title records are unavailable. Counts and readiness are not inferred.</p>
        ) : null}
        {publicationsQ.isError ? (
          <p role="alert" className="text-sm text-accent">Bridge publication records are unavailable. Loop publication state is not inferred.</p>
        ) : null}

        <section className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold">Title operations</h3>
              <p className="text-xs text-muted">The next required action is shown for each canonical production title.</p>
            </div>
            <a href="/workspace" className="text-sm text-accent hover:underline">Open title workspace</a>
          </div>
          {titlesQ.isPending ? <p className="text-sm text-muted">Loading production titles…</p> : null}
          {!titlesQ.isPending && !titlesQ.isError && titles.length === 0 ? (
            <p className="rounded-xl border border-line bg-surface p-4 text-sm text-muted">
              No canonical production title records were returned.
            </p>
          ) : null}
          <div className="grid gap-3">
            {titles.map((title) => (
              <TitleOperation key={title.id} title={title} />
            ))}
          </div>
          <TitlePosterGallery titles={titles} />
        </section>

        <ReleasePreflight titles={titles} />

        <section className="space-y-3">
          <div>
            <h3 className="text-base font-semibold">Founder navigation</h3>
            <p className="text-xs text-muted">Task-oriented access. Studio ingest and uploads remain in the Studio workspace.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <Command href="/admin/workstations" title="Review & Approval" detail="Submissions, QC and Legal review queues" />
            <Command href="/workspace" title="Titles" detail="Canonical title records and evidence" />
            <Command href="/cms?tab=licensing" title="Rights & Licensing" detail="Rights grants, agreements and commercial terms" />
            <Command href="/cms?tab=publishing" title="Distribution" detail="Bridge authorization and Loop delivery" />
            <Command href="/internal" title="Users & Security" detail="Internal users, roles and permissions" />
            <Command href="/admin-cms" title="Website CMS" detail="Public website content and presentation" />
          </div>
        </section>

        <SystemHealth titlesQuery={titlesQ} publicationsQuery={publicationsQ} />
      </div>
    </BridgeShell>
  );
}

function nextActionFor(title: BridgeTitle) {
  if (title.status === "RIGHTS_REVIEW") return "Independent Legal Reviewer must complete the assigned evidence review.";
  if (title.status === "LICENSING_READY") return "Verify exact-grant legal evidence, owner acceptance and delivery gates; then rerun preflight.";
  if (title.status === "QC_REVIEW") return "Assigned QC Reviewer must verify the current master and artwork.";
  if (title.status === "PREPARING") return "Complete technical preparation and submit the current master and artwork for QC.";
  if (["LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"].includes(title.status)) {
    return "Check the current Loop publication record, delivery state and active rights window.";
  }
  return "Complete the rightful owner submission and the title-specific evidence checklist.";
}

function TitleOperation({ title }: { title: BridgeTitle }) {
  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="font-semibold">{title.name}</h4>
          <span className="rounded-full border border-line px-2 py-0.5 text-[11px] text-muted">
            {title.status.replaceAll("_", " ")}
          </span>
        </div>
        <p className="mt-1 text-xs text-muted">{title.language}{title.year ? " · " + title.year : ""}</p>
        <p className="mt-2 text-sm text-muted">{nextActionFor(title)}</p>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          <span>Poster key: {title.posterKey ? "Mapped" : "Missing"}</span>
          <span>Master key: {title.masterKey ? "Mapped" : "Missing"}</span>
          <span>Protected playback: Not verified</span>
        </div>
      </div>
      <a href={`/title/${encodeURIComponent(title.id)}`} className="shrink-0 text-sm font-medium text-accent hover:underline">
        Open title
      </a>
    </article>
  );
}

type PreflightResult = {
  status: "PASS" | "BLOCKED" | "ERROR";
  reasons: string[];
  checkedAt: string;
};

function ReleasePreflight({ titles }: { titles: BridgeTitle[] }) {
  const [results, setResults] = useState<Record<string, PreflightResult>>({});
  const [runningId, setRunningId] = useState<string | null>(null);

  async function run(titleId: string) {
    setRunningId(titleId);
    try {
      const result = await runLoopPublicationPreflight({ data: { bridgeTitleId: titleId } });
      setResults((current) => ({
        ...current,
        [titleId]: {
          status: result.eligible ? "PASS" : "BLOCKED",
          reasons: Array.isArray(result.reasons) ? result.reasons : [],
          checkedAt: new Date().toISOString(),
        },
      }));
    } catch (error) {
      setResults((current) => ({
        ...current,
        [titleId]: {
          status: "ERROR",
          reasons: [error instanceof Error ? error.message : "Preflight could not be completed."],
          checkedAt: new Date().toISOString(),
        },
      }));
    } finally {
      setRunningId(null);
    }
  }

  return (
    <section className="space-y-3 rounded-2xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold">Release preflight</h3>
          <p className="mt-1 text-xs text-muted">Read-only checks for every canonical production title. No rights, authorization or publication records are changed.</p>
        </div>
        <span className="text-xs text-muted">Production remains HOLD</span>
      </div>
      {titles.map((title) => {
        const result = results[title.id];
        const status = runningId === title.id ? "RUNNING" : result?.status ?? "NOT RUN";
        return (
          <div key={title.id} className="border-t border-line pt-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{title.name}</p>
                <p className="text-xs text-muted">{title.language} · {title.status.replaceAll("_", " ")}</p>
              </div>
              <div className="flex items-center gap-3">
                <span className={
                  status === "PASS" ? "text-xs font-semibold text-emerald-600" :
                  status === "BLOCKED" || status === "ERROR" ? "text-xs font-semibold text-amber-600" :
                  "text-xs font-semibold text-muted"
                }>{status}</span>
                <Button type="button" size="sm" variant="outline" disabled={runningId !== null} onClick={() => void run(title.id)}>
                  {runningId === title.id ? "Checking…" : result ? "Run again" : "Run preflight"}
                </Button>
              </div>
            </div>
            {result ? (
              <div className="mt-2 space-y-1">
                {result.reasons.length ? (
                  <ul className="list-disc space-y-1 pl-5 text-xs text-muted">
                    {result.reasons.map((reason, index) => <li key={index}>{reason}</li>)}
                  </ul>
                ) : (
                  <p className="text-xs text-muted">All preflight checks passed. Publication still requires its separate authorized workflow.</p>
                )}
                <p className="text-[11px] text-muted">Checked {new Date(result.checkedAt).toLocaleString()}</p>
              </div>
            ) : (
              <p className="mt-1 text-xs text-muted">Not checked in this session.</p>
            )}
          </div>
        );
      })}
    </section>
  );
}

function SystemHealth({ titlesQuery, publicationsQuery }: { titlesQuery: any; publicationsQuery: any }) {
  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-base font-semibold">System health</h3>
        <p className="text-xs text-muted">Dashboard data checks are shown separately from external release certification.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <HealthItem label="Bridge title data" state={queryState(titlesQuery)} />
        <HealthItem label="Bridge publication projection" state={queryState(publicationsQuery)} />
        <HealthItem label="OCI storage integrity" state="Not verified here" />
        <HealthItem label="Loop protected playback" state="Not verified here" />
        <HealthItem label="Razorpay Test Mode" state="Not verified here" />
        <HealthItem label="Hostinger OTP email" state="Not verified here" />
      </div>
    </section>
  );
}

function queryState(query: { isPending: boolean; isError: boolean }) {
  return query.isPending ? "Checking" : query.isError ? "Unavailable" : "Connected";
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

function HealthItem({ label, state }: { label: string; state: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-3">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 text-sm font-medium">{state}</p>
    </div>
  );
}
