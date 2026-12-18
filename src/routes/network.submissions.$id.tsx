import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { getStoryConceptDetail } from "@/lib/bridge/story-concept-api";
import type { StoryConceptDetail } from "@/lib/bridge/types";

export const Route = createFileRoute("/network/submissions/$id")({
  component: NetworkConceptPage,
});

const STATUS: Record<string, string> = {
  PENDING: "Submitted — pending Network review",
  UNDER_REVIEW: "Under review",
  APPROVED: "Approved for Network introduction",
  REJECTED: "Not selected",
  INTRODUCED_TO_BUYERS: "Introduced to buyers",
};

function NetworkConceptPage() {
  const { id } = Route.useParams();
  return (
    <RequireBridge allow="workspace">
      {(actor) => (
        <BridgeShell actor={actor} title="Crayons Network submission">
          <main className="mx-auto max-w-3xl space-y-5">
            <Link to="/studio" className="text-sm text-accent hover:underline">← Back to Studio</Link>
            <ConceptDetail id={id} />
          </main>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function ConceptDetail({ id }: { id: string }) {
  const query = useQuery({
    queryKey: ["network-concept", id],
    queryFn: () => getStoryConceptDetail({ data: { id } }),
  });
  if (query.isPending) return <p className="text-sm text-muted">Loading Network submission…</p>;
  if (query.isError || !query.data?.concept) return <p role="alert" className="text-sm">This Network submission is unavailable or you do not have access.</p>;
  const c: StoryConceptDetail = query.data.concept;
  return (
    <article className="space-y-5 rounded-2xl border border-line bg-surface p-5 sm:p-7">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Crayons Network · Story / Concept</p>
        <h1 className="mt-2 font-display text-2xl font-semibold">{c.titleName}</h1>
        <p className="mt-2 text-sm text-muted">{c.language} · Submitted {new Date(c.createdAt).toLocaleDateString()}</p>
      </div>
      <div className="rounded-xl border border-line bg-elevated p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Network status</p>
        <p className="mt-1 font-semibold">{STATUS[c.curationStatus] ?? c.curationStatus}</p>
        <p className="mt-1 text-xs text-muted">This is a concept submission. It does not enter film ingest, QC, rights approval or Loop publication.</p>
      </div>
      {c.logline ? <section><h2 className="text-sm font-semibold">Logline</h2><p className="mt-1 text-sm leading-6">{c.logline}</p></section> : null}
      <section><h2 className="text-sm font-semibold">Synopsis</h2><p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-muted">{c.synopsis}</p></section>
      <div className="grid gap-4 sm:grid-cols-2">
        <section><h2 className="text-sm font-semibold">Genre</h2><p className="mt-1 text-sm text-muted">{c.genre.join(" · ") || "Not specified"}</p></section>
        <section><h2 className="text-sm font-semibold">Target platforms</h2><p className="mt-1 text-sm text-muted">{c.targetPlatforms.join(" · ") || "Not specified"}</p></section>
        <section><h2 className="text-sm font-semibold">Estimated budget</h2><p className="mt-1 text-sm text-muted">{c.estimatedBudgetRange || "Not specified"}</p></section>
      </div>
      {c.treatmentUrl || c.screenplayUrl ? <section className="border-t border-line pt-4"><h2 className="text-sm font-semibold">Submitted material links</h2><p className="mt-1 text-xs text-muted">These links use their source permissions. The Network does not copy or redistribute your documents.</p><div className="mt-2 flex flex-wrap gap-3">{c.treatmentUrl ? <a href={c.treatmentUrl} target="_blank" rel="noreferrer" className="text-sm text-accent underline">Open treatment</a> : null}{c.screenplayUrl ? <a href={c.screenplayUrl} target="_blank" rel="noreferrer" className="text-sm text-accent underline">Open screenplay</a> : null}</div></section> : null}
      {c.adminNotes ? <section className="border-t border-line pt-4"><h2 className="text-sm font-semibold">Internal curation note</h2><p className="mt-1 whitespace-pre-wrap text-sm text-muted">{c.adminNotes}</p></section> : null}
      <p className="border-t border-line pt-4 text-xs text-muted">Last updated: {new Date(c.updatedAt).toLocaleString()}</p>
    </article>
  );
}
