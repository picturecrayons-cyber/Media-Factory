import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listTestTitleAuditRecords } from "@/lib/bridge/title-audit";

export const Route = createFileRoute("/title-audit")({ component: TestTitleAuditDesk });

function TestTitleAuditDesk() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => (
        <BridgeShell actor={actor} title="Internal Test Record Audit">
          <TestTitleAuditBody />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value.toLocaleString()}</p>
    </div>
  );
}

function StatePill({ children, tone = "muted" }: { children: ReactNode; tone?: "muted" | "danger" | "warning" | "success" }) {
  const tones = {
    muted: "border-line text-muted",
    danger: "border-red-500/30 text-red-700 dark:text-red-300",
    warning: "border-amber-500/30 text-amber-700 dark:text-amber-300",
    success: "border-emerald-500/30 text-emerald-700 dark:text-emerald-300",
  };
  return <span className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-medium ${tones[tone]}`}>{children}</span>;
}

function TestTitleAuditBody() {
  const audit = useQuery({
    queryKey: ["internal-test-title-audit"],
    queryFn: () => listTestTitleAuditRecords(),
    retry: false,
  });
  const data = audit.data;
  const records = data?.titles ?? [];

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-line bg-surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold">Read-only quarantine inventory</h2>
            <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted">
              Internal Super Admin audit only. This page does not archive titles, change lifecycle states,
              update rights or legal records, modify assets, or access OCI objects.
              Missing OCI provenance is shown as NOT VERIFIED, never as proof that an object is absent.
            </p>
          </div>
          <StatePill tone="warning">NO ARCHIVE ACTIONS</StatePill>
        </div>
      </section>

      {audit.isError ? (
        <p role="alert" className="rounded-xl border border-red-500/30 p-4 text-sm text-red-700 dark:text-red-300">
          Test-record audit could not be loaded. No records were changed.
        </p>
      ) : null}
      {audit.isPending ? <p className="text-sm text-muted">Loading internal audit inventory…</p> : null}

      {data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Metric label="Test-labelled title records" value={data.summary.titleCount} />
            <Metric label="Associated asset rows" value={data.summary.assetCount} />
            <Metric label="Complete OCI provenance" value={data.summary.assetsWithCompleteOciProvenance} />
            <Metric label="OCI provenance incomplete" value={data.summary.assetsWithMissingOciProvenance} />
          </div>

          {records.length === 0 ? (
            <div className="rounded-xl border border-line bg-surface p-5 text-sm text-muted">
              No test-labelled records were found in this database environment.
            </div>
          ) : null}

          <div className="space-y-3">
            {records.map((record) => {
              const blocked = record.status !== "DRAFT" || Boolean(record.archivedAt) ||
                Boolean(record.mergedIntoTitleId) || record.assetCount > 0 ||
                record.dependencyCount > 0;
              return (
                <article key={record.id} className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="font-semibold">{record.name}</h3>
                      <p className="mt-1 break-all font-mono text-[11px] text-muted">{record.id}</p>
                      <p className="mt-1 text-xs text-muted">
                        {record.ownerAccountType.replaceAll("_", " ")} · {record.submissionType ?? "submission type unknown"}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <StatePill>{record.status}</StatePill>
                      <StatePill tone={blocked ? "danger" : "warning"}>
                        {blocked ? "Archive blocked" : "Not cleared — manual review"}
                      </StatePill>
                    </div>
                  </div>

                  <div className="mt-4 grid gap-2 sm:grid-cols-3">
                    <div className="rounded-lg bg-elevated p-3">
                      <p className="text-[11px] text-muted">Asset rows</p>
                      <p className="mt-1 text-lg font-semibold tabular-nums">{record.assetCount}</p>
                    </div>
                    <div className="rounded-lg bg-elevated p-3">
                      <p className="text-[11px] text-muted">Linked dependency rows</p>
                      <p className="mt-1 text-lg font-semibold tabular-nums">{record.dependencyCount}</p>
                    </div>
                    <div className="rounded-lg bg-elevated p-3">
                      <p className="text-[11px] text-muted">OCI provenance</p>
                      <p className="mt-1 text-sm font-semibold">
                        {record.assetCount === 0 ? "No Bridge asset rows" :
                          `${record.completeOciProvenanceCount} / ${record.assetCount} complete`}
                      </p>
                      <p className="text-[11px] text-muted">Object existence not verified by this screen</p>
                    </div>
                  </div>

                  <div className="mt-4 grid gap-3 lg:grid-cols-2">
                    <section className="rounded-lg border border-line p-3">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">Legal cases</h4>
                      {Object.keys(record.legalStatuses).length ? (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {Object.entries(record.legalStatuses).map(([status, count]) => (
                            <StatePill key={status}>{status}: {count}</StatePill>
                          ))}
                        </div>
                      ) : <p className="mt-2 text-sm text-muted">No linked Legal Case rows found.</p>}
                      <h4 className="mt-4 text-xs font-semibold uppercase tracking-wide text-muted">Rights grants</h4>
                      {Object.keys(record.rightsStatuses).length ? (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {Object.entries(record.rightsStatuses).map(([status, count]) => (
                            <StatePill key={status}>{status}: {count}</StatePill>
                          ))}
                        </div>
                      ) : <p className="mt-2 text-sm text-muted">No linked rights-grant rows found.</p>}
                    </section>

                    <section className="rounded-lg border border-line p-3">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">Dependency register</h4>
                      {record.dependencies.length ? (
                        <ul className="mt-2 space-y-1.5">
                          {record.dependencies.map((dependency) => (
                            <li key={dependency.relation} className="flex items-start justify-between gap-3 text-xs">
                              <span className="break-all text-muted">{dependency.relation}</span>
                              <span className="shrink-0 font-semibold tabular-nums">{dependency.count}</span>
                            </li>
                          ))}
                        </ul>
                      ) : <p className="mt-2 text-sm text-muted">No blocking linked rows detected in the discovered title-reference columns.</p>}
                      {record.retainedAuditHistory.length ? (
                        <>
                          <h4 className="mt-4 text-xs font-semibold uppercase tracking-wide text-muted">Preserved audit history (non-blocking)</h4>
                          <ul className="mt-2 space-y-1.5">
                            {record.retainedAuditHistory.map((history) => (
                              <li key={history.relation} className="flex items-start justify-between gap-3 text-xs">
                                <span className="break-all text-muted">{history.relation}</span>
                                <span className="shrink-0 font-semibold tabular-nums">{history.count}</span>
                              </li>
                            ))}
                          </ul>
                        </>
                      ) : null}
                    </section>
                  </div>

                  <details className="mt-4 rounded-lg border border-line p-3">
                    <summary className="cursor-pointer text-sm font-semibold">
                      Asset inventory ({record.assetCount})
                    </summary>
                    {record.assets.length ? (
                      <div className="mt-3 overflow-x-auto">
                        <table className="w-full min-w-[760px] text-left text-xs">
                          <thead className="border-b border-line text-muted">
                            <tr>
                              <th className="py-2 pr-3">Asset ID</th>
                              <th className="py-2 pr-3">Kind</th>
                              <th className="py-2 pr-3">Bytes</th>
                              <th className="py-2 pr-3">Legacy key</th>
                              <th className="py-2 pr-3">Provider / Bucket</th>
                              <th className="py-2 pr-3">Verified key / time</th>
                              <th className="py-2">SHA-256</th>
                            </tr>
                          </thead>
                          <tbody>
                            {record.assets.map((asset) => (
                              <tr key={asset.asset_id} className="border-b border-line/70 align-top">
                                <td className="break-all py-2 pr-3 font-mono">{asset.asset_id}</td>
                                <td className="py-2 pr-3">{asset.kind}</td>
                                <td className="py-2 pr-3 tabular-nums">{Number(asset.byte_size ?? 0).toLocaleString()}</td>
                                <td className="py-2 pr-3">{asset.legacy_key_present ? "Present" : "Missing"}</td>
                                <td className="py-2 pr-3">
                                  {asset.provider_present ? "Provider recorded" : "Provider missing"} /
                                  {" "}{asset.bucket_present ? "Bucket recorded" : "Bucket missing"}
                                </td>
                                <td className="py-2 pr-3">
                                  {asset.verified_key_present ? "Key recorded" : "Key missing"} /
                                  {" "}{asset.verified_at ? "Time recorded" : "Time missing"}
                                </td>
                                <td className="py-2">{asset.sha256_present ? "Present" : "Missing"}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="mt-3 text-sm text-muted">No Bridge asset rows are linked to this title.</p>
                    )}
                  </details>
                </article>
              );
            })}
          </div>
        </>
      ) : null}
    </div>
  );
}
