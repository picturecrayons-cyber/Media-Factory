import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { listMyStoryConcepts } from "@/lib/bridge/story-concept-api";
import { STORY_CONCEPT_ENABLED } from "@/lib/bridge/story-concept";

const STATUS_LABEL: Record<string, string> = {
  PENDING: "Payment verified · awaiting review",
  UNDER_REVIEW: "Under review",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  INTRODUCED_TO_BUYERS: "Introduced to buyers",
};

function listLogline(value: string | null | undefined) {
  const text = value?.trim() ?? "";
  if (!text.includes(" ") || !/[a-zA-Z]{3,}/.test(text)) return "";
  return text.length > 80 ? `${text.slice(0, 80)}…` : text;
}

export function MyStoryConcepts() {
  const query = useQuery({
    queryKey: ["my-story-concepts"],
    queryFn: () => listMyStoryConcepts(),
    enabled: STORY_CONCEPT_ENABLED,
    retry: 1,
  });

  return (
    <section aria-labelledby="my-story-concepts-heading" className="space-y-3">
      <div>
        <h3 id="my-story-concepts-heading" className="text-lg font-semibold">My Story / Concept submissions</h3>
        <p className="mt-1 text-sm text-muted">Track payment confirmation and the separate curation decision here.</p>
      </div>
      <Link to="/submit-concept" className="inline-flex min-h-10 items-center rounded-full bg-accent px-4 py-2 text-sm font-semibold text-bg hover:opacity-90">
        + Submit Story / Concept
      </Link>
      {!STORY_CONCEPT_ENABLED ? (
        <p role="status" className="rounded-lg border border-line p-3 text-sm text-muted">
          Story / Concept submission is not enabled in this environment. No payment can be taken.
        </p>
      ) : query.isPending ? (
        <p role="status" className="rounded-lg border border-line p-3 text-sm text-muted">Loading your submissions…</p>
      ) : query.isError ? (
        <div role="alert" className="rounded-lg border border-line p-3 text-sm">
          <p>Your Story / Concept submissions could not be loaded. Your records have not been changed.</p>
          <button type="button" onClick={() => void query.refetch()} className="mt-2 font-semibold text-accent underline">Retry</button>
        </div>
      ) : (query.data?.concepts ?? []).length === 0 ? (
        <p className="rounded-lg border border-dashed border-line p-3 text-sm text-muted">
          No Story / Concept submissions yet. Start a submission above; the approved fee and tax will be shown before checkout.
        </p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {(query.data?.concepts ?? []).map((c) => {
            const logline = listLogline(c.logline);
            return (
              <li key={c.id}>
                <Link to="/title/$id" params={{ id: c.title_id }} className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 hover:bg-fg/5">
                  <div>
                    <p className="font-medium">{(c as { titleName?: string }).titleName ?? "Story / Concept"}</p>
                    <p className="text-sm text-muted">{STATUS_LABEL[c.curation_status] ?? c.curation_status}{logline ? ` · ${logline}` : ""}</p>
                  </div>
                  <span className="text-sm font-semibold text-accent">View status →</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
