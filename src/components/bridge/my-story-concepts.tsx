import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listMyStoryConcepts } from "@/lib/bridge/story-concept-api";
import { getMyConceptMappingStatus, setCreatorNameConsent } from "@/lib/bridge/story-buyer-mapping";
import { STORY_CONCEPT_ENABLED } from "@/lib/bridge/story-concept";
import type { BridgeActor } from "@/lib/bridge/session";

const STATUS_LABEL: Record<string, string> = {
  PENDING: "Pending review",
  UNDER_REVIEW: "Under review",
  APPROVED: "Shortlisted",
  REJECTED: "Not taken forward",
  INTRODUCED_TO_BUYERS: "Mapped to buyers",
};

function listLogline(value: string | null | undefined) {
  const text = value?.trim() ?? "";
  if (!text.includes(" ") || !/[a-zA-Z]{3,}/.test(text)) return "";
  return text.length > 80 ? `${text.slice(0, 80)}…` : text;
}

export function MyStoryConcepts({ actor }: { actor: BridgeActor }) {
  const qc = useQueryClient();
  const statusQ = useQuery({ queryKey: ["my-concept-mapping-status", actor.userId], queryFn: () => getMyConceptMappingStatus(), enabled: STORY_CONCEPT_ENABLED });
  const consent = useMutation({
    mutationFn: (input: { id: string; consent: boolean }) => setCreatorNameConsent({ data: input }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["my-concept-mapping-status"] }),
  });
  const query = useQuery({
    queryKey: ["my-story-concepts", actor.userId],
    queryFn: () => listMyStoryConcepts(),
    enabled: STORY_CONCEPT_ENABLED,
  });

  if (!STORY_CONCEPT_ENABLED) return null;
  if (query.isLoading) return <p className="text-sm text-muted">Loading concepts…</p>;
  if (query.isError) return null;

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
                    {statusQ.data?.statuses.find((x) => x.id === c.id)?.label ?? STATUS_LABEL[c.curation_status] ?? c.curation_status}
                    {logline ? ` · ${logline}` : ""}
                  </p>
                </div>
              </Link>
              <label className="flex items-center gap-2 px-4 pb-4 text-xs text-muted">
                <input type="checkbox"
                  checked={statusQ.data?.statuses.find((x) => x.id === c.id)?.creatorNameConsent ?? false}
                  onChange={(e) => consent.mutate({ id: c.id, consent: e.target.checked })} />
                Show my name to mapped buyers (otherwise anonymous)
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
