import { useQuery } from "@tanstack/react-query";
import { getTitleWorkflow } from "@/lib/bridge/workflow";
import { loopLicenseReviewBlockers } from "@/lib/bridge/workflow-policy";
import type { BridgeTitle } from "@/lib/bridge/types";

export function TitleRightsPanel({ title }: { title: BridgeTitle }) {
  const query = useQuery({
    queryKey: ["title-workflow-rights-panel", title.id],
    queryFn: () => getTitleWorkflow({ data: { titleId: title.id } }),
  });
  if (query.isPending) return <p className="text-sm text-muted">Loading rights records…</p>;
  if (query.isError) return <p role="alert" className="text-sm text-red-600">Rights records unavailable: {query.error.message}</p>;
  const grants = query.data?.grants ?? [];
  return (
    <section className="space-y-4 rounded-2xl border border-line bg-surface p-5">
      <div>
        <h2 className="font-display text-xl font-semibold">Rights & licensing records</h2>
        <p className="mt-1 text-sm text-muted">Declared rights are not approvals. Only a valid grant with accepted legal documents and an authorized review decision can satisfy the rights gate.</p>
      </div>
      {grants.length === 0 ? <p className="rounded-lg border border-dashed border-line p-4 text-sm text-muted">No rights grants recorded.</p> : null}
      {grants.map((grant) => {
        const blockers = loopLicenseReviewBlockers(grant);
        return (
          <article key={grant.id} className="space-y-2 rounded-xl border border-line p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-sm">Rights grant</strong>
              <span className="rounded-full border border-line px-3 py-1 text-xs">{grant.status}</span>
            </div>
            <p className="text-xs text-muted">Territories: {grant.territories.join(", ") || "Not recorded"}</p>
            <p className="text-xs text-muted">Languages: {grant.languages.join(", ") || "Not recorded"}</p>
            <p className="text-xs text-muted">Media / exploitation: {grant.media.join(", ") || "Not recorded"}</p>
            <p className="text-xs text-muted">Validity: {grant.window_start || "Missing"} → {grant.window_end || "Missing"}</p>
            <p className="text-xs text-muted">Exclusivity: {grant.exclusivity || "Not recorded"}</p>
            {(grant.evidence ?? []).map((item, index) => (
              <div key={index} className="rounded-lg bg-elevated p-3 text-xs">
                <p>Agreement: {item.agreementReference || "Not recorded"}</p>
                <p>Ownership reference: {item.ownershipReference || "Not recorded"}</p>
                <p>Revenue split: {item.commercialTerms ? `${item.commercialTerms.rightsOwnerSharePct}% rights owner / ${item.commercialTerms.distributorSharePct}% distributor` : "Not recorded"}</p>
                <p>Sublicensing: {item.sublicensing || "Not recorded"}</p>
                <p>Promotional rights: {item.promotionalRights || "Not recorded"}</p>
              </div>
            ))}
            {blockers.length ? <ul className="list-disc space-y-1 pl-5 text-xs text-muted">{blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}</ul> : <p className="text-xs text-muted">Commercial fields recorded. Documentary review remains a separate gate.</p>}
          </article>
        );
      })}
    </section>
  );
}
