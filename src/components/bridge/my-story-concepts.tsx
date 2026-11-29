import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { listMyStoryConcepts } from "@/lib/bridge/story-concept-api";
import { STORY_CONCEPT_ENABLED } from "@/lib/bridge/story-concept";
import { workspaceConceptsQueryKey, withQueryTimeout, type WorkspaceQueryActor } from "@/lib/bridge/creator-query-policy";

const STATUS_LABEL: Record<string, string> = {
  PENDING: "Pending review",
  UNDER_REVIEW: "Under review",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  INTRODUCED_TO_BUYERS: "Introduced",
};

function listLogline(value: string | null | undefined) {
  const text = value?.trim() ?? "";
  if (!text.includes(" ") || !/[a-zA-Z]{3,}/.test(text)) return "";
  return text.length > 80 ? `${text.slice(0, 80)}…` : text;
}

export function MyStoryConcepts({ actor }: { actor: WorkspaceQueryActor }) {
  const query = useQuery({
    queryKey: workspaceConceptsQueryKey(actor),
    queryFn: () => withQueryTimeout(listMyStoryConcepts(), "Story & Concept"),
    enabled: STORY_CONCEPT_ENABLED,
    retry: 0,
    staleTime: 15_000,
    gcTime: 5 * 60_000,
  });

  if (!STORY_CONCEPT_ENABLED) return null;
  if (query.isPending) return <p className="text-sm text-muted" role="status">Loading concepts…</p>;
  if (query.isError) {
    return (
      <div role="alert" className="rounded-xl border border-line bg-surface p-4 text-sm">
        <p>Story & Concept records could not be loaded. Your submissions have not been changed.</p>
        <button type="button" onClick={() => void query.refetch()} className="mt-3 font-semibold text-accent underline">
          Retry
        </button>
      </div>
    );
  }

  const concepts = query.data?.concepts ?? [];
  if (!concepts.length) return null;

  return (
    <section>
      <h2 className="mb-3 text-lg font-semibold">Story concepts</h2>
      <ul className="divide-y divide-line rounded-sm border border-line">
        {concepts.map((c) => {
          const logline = listLogline(c.logline);
          return (
            <li key={c.id}>
              <Link
                to="/title/$id"
                params={{ id: c.title_id }}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 hover:bg-fg/5"
              >
                <div>
                  <p className="font-medium">{(c as { titleName?: string }).titleName ?? "Concept"}</p>
                  <p className="text-sm text-muted">
                    {STATUS_LABEL[c.curation_status] ?? c.curation_status}
                    {logline ? ` · ${logline}` : ""}
                  </p>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
