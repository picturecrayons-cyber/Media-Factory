import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { mergeDuplicateTitle, previewDuplicateTitleMerge } from "@/lib/bridge/duplicate-title-merge";

const CANONICAL_TITLE_ID = "858f0ec5a11bc9acd2e9c20266541a3a";
const RETIRING_TITLE_ID = "5e31265a39ab3b3d0bb8d6cbad3d51bc";

export const Route = createFileRoute("/admin/duplicate-title-merge")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: DuplicateTitleMergePage,
});

function DuplicateTitleMergePage() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => (
        <BridgeShell actor={actor} title="Duplicate Title Reconciliation">
          <MergeDesk />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function MergeDesk() {
  const [identityConfirmed, setIdentityConfirmed] = useState(false);
  const [mergeConfirmed, setMergeConfirmed] = useState(false);
  const preview = useMutation({
    mutationFn: () => previewDuplicateTitleMerge({
      data: {
        canonicalTitleId: CANONICAL_TITLE_ID,
        retiringTitleId: RETIRING_TITLE_ID,
        identityConfirmed,
      },
    }),
    onSuccess: () => setMergeConfirmed(false),
  });
  const merge = useMutation({
    mutationFn: () => mergeDuplicateTitle({
      data: {
        canonicalTitleId: CANONICAL_TITLE_ID,
        retiringTitleId: RETIRING_TITLE_ID,
        expectedDecision: "SAFE",
        identityConfirmed: true,
      },
    }),
  });
  const result = preview.data;
  const canonical = result?.preview.canonical;
  const retiring = result?.preview.retiring;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-accent">Super Admin · Read-first workflow</p>
        <h2 className="font-display text-2xl font-semibold">FJJFV → Malayalakkara Residency</h2>
        <p className="text-sm text-muted">
          Keep Malayalakkara Residency as the canonical Bridge record. FJJFV is the proposed retiring duplicate.
          This workflow never transfers ownership or grants rights.
        </p>
      </header>

      <section className="grid gap-3 sm:grid-cols-2">
        <article className="rounded-xl border border-line bg-surface p-4">
          <p className="text-xs uppercase tracking-wider text-muted">Canonical record</p>
          <h3 className="mt-1 font-semibold">Malayalakkara Residency</h3>
          <p className="mt-2 break-all text-xs text-muted">{CANONICAL_TITLE_ID}</p>
        </article>
        <article className="rounded-xl border border-line bg-surface p-4">
          <p className="text-xs uppercase tracking-wider text-muted">Proposed duplicate</p>
          <h3 className="mt-1 font-semibold">FJJFV</h3>
          <p className="mt-2 break-all text-xs text-muted">{RETIRING_TITLE_ID}</p>
        </article>
      </section>

      <section className="space-y-3 rounded-xl border border-line bg-surface p-4">
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            checked={identityConfirmed}
            onChange={(event) => setIdentityConfirmed(event.target.checked)}
            className="mt-1"
          />
          <span>I confirm that FJJFV and Malayalakkara Residency refer to the same underlying film. This confirmation does not change title ownership or legal rights.</span>
        </label>
        <Button
          type="button"
          disabled={!identityConfirmed || preview.isPending}
          onClick={() => preview.mutate()}
        >
          {preview.isPending ? "Scanning records…" : "Run Preview collision scan"}
        </Button>
        {preview.isError ? (
          <p role="alert" className="text-sm text-accent">
            {preview.error instanceof Error ? preview.error.message : "Preview scan unavailable. No merge was performed."}
          </p>
        ) : null}
      </section>

      {result ? (
        <section className="space-y-4 rounded-xl border border-line bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-semibold">Collision scan result</h3>
            <span className={result.decision === "SAFE" ? "rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-600" : "rounded-full bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-600"}>
              {result.decision}
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <RecordSummary label="Canonical" record={canonical} />
            <RecordSummary label="Retiring" record={retiring} />
          </div>
          {result.reasons.length ? (
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
              {result.reasons.map((reason) => <li key={reason}>{reason.replaceAll("_", " ")}</li>)}
            </ul>
          ) : <p className="text-sm text-muted">No configured rights, buyer, asset, delivery or Loop collisions detected.</p>}
          <p className="text-xs text-muted">
            Merge is available only when the server returns SAFE. Different owner accounts are a HOLD condition.
            Existing rights grants, QC/legal decisions and payment records are not automatically approved by merging.
          </p>
          {result.decision === "SAFE" ? (
            <div className="space-y-3 border-t border-line pt-4">
              <label className="flex items-start gap-3 text-sm">
                <input type="checkbox" checked={mergeConfirmed} onChange={(event) => setMergeConfirmed(event.target.checked)} className="mt-1" />
                <span>I understand this will retain the canonical record, repoint supported references, and preserve the retiring record as an audited redirect.</span>
              </label>
              <Button
                type="button"
                disabled={!mergeConfirmed || merge.isPending || merge.isSuccess}
                onClick={() => merge.mutate()}
              >
                {merge.isPending ? "Merging…" : "Confirm Preview merge"}
              </Button>
            </div>
          ) : null}
          {merge.isError ? (
            <p role="alert" className="text-sm text-accent">
              {merge.error instanceof Error ? merge.error.message : "Merge blocked. No merge was completed."}
            </p>
          ) : null}
          {merge.data?.ok ? (
            <p role="status" className="text-sm font-semibold text-emerald-600">
              Preview merge completed. Audit reference: {merge.data.mergeId}
            </p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

type MergeRecordSummary = {
  title: { name: string; language: string | null; status: string };
  rights: unknown[];
  buyers: unknown[];
  assets: unknown[];
  deliveries: unknown[];
  publications: unknown[];
};

function RecordSummary({ label, record }: { label: string; record: MergeRecordSummary | null | undefined }) {
  if (!record?.title) return <div className="rounded-lg bg-elevated p-3 text-sm">{label}: record unavailable</div>;
  return (
    <div className="rounded-lg bg-elevated p-3">
      <p className="text-xs uppercase tracking-wider text-muted">{label}</p>
      <p className="mt-1 font-semibold">{record.title.name}</p>
      <p className="text-xs text-muted">{record.title.language ?? "Language unknown"} · {record.title.status}</p>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <dt className="text-muted">Rights grants</dt><dd>{record.rights.length}</dd>
        <dt className="text-muted">Buyer mappings</dt><dd>{record.buyers.length}</dd>
        <dt className="text-muted">Asset versions</dt><dd>{record.assets.length}</dd>
        <dt className="text-muted">Delivery packages</dt><dd>{record.deliveries.length}</dd>
        <dt className="text-muted">Loop publications</dt><dd>{record.publications.length}</dd>
      </dl>
    </div>
  );
}
