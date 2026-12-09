import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listInternalTestRecords, verifyInternalTestAssets } from "@/lib/bridge/internal-test-records";

export const Route = createFileRoute("/admin/internal-tests")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: InternalTestRecordsPage,
});

const BATCH_SIZE = 2;

function InternalTestRecordsPage() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => (
        <BridgeShell actor={actor} title="Internal Test Records">
          <InternalTestRecordsBody />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function InternalTestRecordsBody() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["bridge-internal-test-records"],
    queryFn: () => listInternalTestRecords(),
    retry: 1,
  });
  const [verifying, setVerifying] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [results, setResults] = useState<Array<{
    assetId: string;
    titleId: string;
    titleName: string;
    kind: string;
    status: string;
    byteSize: number | null;
    expectedByteSize: number | null;
    contentType: string | null;
    checksumSha256: string | null;
    checksumBasis: string | null;
    etag: string | null;
    auditRecorded: boolean;
    detail?: string;
  }>>([]);
  const [verificationError, setVerificationError] = useState<string | null>(null);

  async function runVerification() {
    if (verifying || query.data?.summary.assetCount === undefined) return;
    const total = query.data.summary.assetCount;
    setVerifying(true);
    setVerificationError(null);
    setResults([]);
    setProgress({ done: 0, total });
    try {
      const collected: typeof results = [];
      for (let offset = 0; offset < total; offset += BATCH_SIZE) {
        const batch = await verifyInternalTestAssets({ data: { offset, limit: BATCH_SIZE } });
        collected.push(...batch.results);
        setResults([...collected]);
        setProgress({ done: Math.min(offset + batch.processedCount, total), total });
      }
      await queryClient.invalidateQueries({ queryKey: ["bridge-internal-test-records"] });
    } catch (error) {
      setVerificationError(error instanceof Error ? error.message : "OCI verification did not complete.");
    } finally {
      setVerifying(false);
    }
  }

  const records = query.data?.records ?? [];
  const summary = query.data?.summary;
  const successful = results.filter((item) =>
    ["SHA256_MATCHED_EXISTING", "SHA256_BASELINE_CAPTURED"].includes(item.status),
  ).length;
  const headOnly = results.filter((item) => item.status === "OBJECT_PRESENT_SHA256_DEFERRED_SIZE_LIMIT").length;
  const failed = results.filter((item) =>
    ![
      "SHA256_MATCHED_EXISTING",
      "SHA256_BASELINE_CAPTURED",
      "OBJECT_PRESENT_SHA256_DEFERRED_SIZE_LIMIT",
    ].includes(item.status),
  ).length;

  if (query.isPending) {
    return <p className="p-6 text-sm text-muted">Loading internal test records…</p>;
  }
  if (query.isError || !query.data) {
    return (
      <section className="rounded-2xl border border-line bg-surface p-6">
        <p className="text-sm text-accent">Internal test records could not be loaded. No catalogue classification is assumed.</p>
        <Link to="/admin" className="mt-3 inline-block text-sm text-accent hover:underline">Back to Super Admin</Link>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Super Admin · Internal Only</p>
            <h2 className="mt-1 font-display text-2xl font-semibold">Internal Test Records</h2>
          </div>
          <Link to="/admin" className="text-sm text-accent hover:underline">← Super Admin</Link>
        </div>
        <p className="max-w-3xl text-sm leading-relaxed text-muted">
          This isolated view contains only the ten records identified in the Production cleanup audit.
          Real film records are not included here. No title, rights, legal, publication or archive action is available on this screen.
        </p>
      </header>

      <section className="grid gap-3 sm:grid-cols-3">
        <Metric label="Records found / expected" value={String(summary?.recordCount ?? 0) + " / " + String(summary?.expectedRecordCount ?? 10)} />
        <Metric label="Linked asset rows" value={String(summary?.assetCount ?? 0)} />
        <Metric label="Archive-eligible records" value={String(summary?.archiveEligibleCount ?? 0)} />
      </section>
      {summary?.missingRecordIds.length ? (
        <p role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-500">
          Expected test records are missing from this database binding: {summary.missingRecordIds.join(", ")}. Do not archive or assume the audit set is complete.
        </p>
      ) : null}

      <section className="space-y-3 rounded-2xl border border-line bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-lg font-semibold">OCI object verification</h3>
            <p className="mt-1 text-xs text-muted">
              Production OCI only · HEAD plus bounded GET/SHA-256 · 25 MiB maximum per object · audit ledger only
            </p>
          </div>
          <Button type="button" disabled={verifying || !summary?.assetCount} onClick={() => void runVerification()}>
            {verifying ? "Verifying…" : results.length ? "Run verification again" : "Verify all linked assets"}
          </Button>
        </div>
        <p className="text-xs leading-relaxed text-muted">
          Objects above the streaming limit receive HEAD-only confirmation and remain flagged for a separate checksum review.
          Where no previous checksum exists, the SHA-256 is recorded as a new fingerprint baseline—not as a comparison against an earlier trusted checksum.
          Results are written to the audit ledger. Asset rows, title records and OCI objects are not changed.
        </p>
        {verifying ? (
          <div className="space-y-2">
            <div className="h-2 overflow-hidden rounded-full bg-elevated">
              <div className="h-full bg-accent transition-all" style={{ width: progress.total ? (progress.done / progress.total) * 100 + "%" : "0%" }} />
            </div>
            <p className="text-xs tabular-nums text-muted">{progress.done} / {progress.total} assets processed</p>
          </div>
        ) : null}
        {verificationError ? <p role="alert" className="text-sm text-accent">{verificationError}</p> : null}
        {results.length ? (
          <div className="grid gap-2 sm:grid-cols-3">
            <Metric label="SHA-256 matched / baseline" value={String(successful)} />
            <Metric label="HEAD only · size deferred" value={String(headOnly)} />
            <Metric label="Needs attention" value={String(failed)} />
          </div>
        ) : null}
        {results.length ? (
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="border-b border-line text-muted">
                <tr>
                  <th className="px-3 py-3">Asset / title</th>
                  <th className="px-3 py-3">Kind</th>
                  <th className="px-3 py-3">Result</th>
                  <th className="px-3 py-3">OCI bytes</th>
                  <th className="px-3 py-3">SHA-256</th>
                  <th className="px-3 py-3">Audit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {results.map((item) => (
                  <tr key={item.assetId}>
                    <td className="px-3 py-3">
                      <p className="font-medium">{item.titleName}</p>
                      <p className="text-[10px] text-muted">{item.assetId}</p>
                    </td>
                    <td className="px-3 py-3">{item.kind}</td>
                    <td className="px-3 py-3">{item.status.replaceAll("_", " ")}</td>
                    <td className="px-3 py-3 tabular-nums">{item.byteSize?.toLocaleString("en-IN") ?? "—"}</td>
                    <td className="px-3 py-3">{item.checksumSha256 ? item.checksumSha256.slice(0, 16) + "…" : "Not established"}</td>
                    <td className="px-3 py-3">{item.auditRecorded ? "Recorded" : "Not recorded"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      <section className="space-y-3">
        <div>
          <h3 className="font-display text-lg font-semibold">Preserved internal records</h3>
          <p className="text-xs text-muted">Exact title ID allowlist · linked history retained · no archive operation</p>
        </div>
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
          <table className="w-full min-w-[1180px] text-left text-xs">
            <thead className="border-b border-line text-muted">
              <tr>
                <th className="px-3 py-3">Title</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-3 py-3">Assets</th>
                <th className="px-3 py-3">Rights</th>
                <th className="px-3 py-3">Legal</th>
                <th className="px-3 py-3">QC</th>
                <th className="px-3 py-3">Payments</th>
                <th className="px-3 py-3">Submissions</th>
                <th className="px-3 py-3">Delivery / Loop</th>
                <th className="px-3 py-3">Archive review</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {records.map((record) => (
                <tr key={record.id}>
                  <td className="px-3 py-3">
                    <p className="font-semibold">{record.name}</p>
                    <p className="text-[10px] text-muted">{record.id}</p>
                  </td>
                  <td className="px-3 py-3">{record.status.replaceAll("_", " ")}</td>
                  <td className="px-3 py-3 tabular-nums">{record.assetCount}</td>
                  <td className="px-3 py-3 tabular-nums">{record.dependencies.rightsGrants}</td>
                  <td className="px-3 py-3 tabular-nums">{record.dependencies.legalCases + record.dependencies.legalEvidenceReviews}</td>
                  <td className="px-3 py-3 tabular-nums">{record.dependencies.qcCases}</td>
                  <td className="px-3 py-3 tabular-nums">{record.dependencies.payments + record.dependencies.entitlements}</td>
                  <td className="px-3 py-3 tabular-nums">{record.dependencies.storyConceptSubmissions + record.dependencies.submissionIntake + record.dependencies.ownerSubmissions}</td>
                  <td className="px-3 py-3 tabular-nums">{record.dependencies.deliveries + record.dependencies.loopPublications + record.dependencies.loopTitles}</td>
                  <td className="px-3 py-3">
                    <p className={record.archiveEligible ? "font-semibold text-amber-500" : "font-semibold text-emerald-500"}>
                      {record.archiveEligible ? "Review candidate only" : "Preserve"}
                    </p>
                    <p className="mt-1 max-w-[260px] text-[10px] text-muted">
                      {record.archiveEligible ? "Requires a separate reviewed archive decision." : record.archiveBlockers.slice(0, 4).join(" · ")}
                    </p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="text-xs text-muted">
        This view is read-only for title and asset records. Verification adds audit evidence only. It does not archive records,
        delete data, change ingest provenance, update storage-object linkage, alter film rights, or publish to Crayons Loop.
      </p>
    </div>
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
