import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import {
  listPendingStoryConcepts,
  updateStoryConceptCuration,
} from "@/lib/bridge/story-concept-api";
import type { CurationStatus, StoryConceptSubmission } from "@/lib/bridge/story-concept";

type PendingConcept = StoryConceptSubmission & {
  titleName?: string;
  ownerUserId?: string;
};

type CurationUpdate = {
  id: string;
  status: CurationStatus;
  adminNotes: string;
};

const STATUS_LABEL: Record<string, string> = {
  PENDING: "Pending",
  UNDER_REVIEW: "Under review",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  INTRODUCED_TO_BUYERS: "Introduced to buyers",
};

export function StoryConceptDesk() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["admin-story-concepts"],
    queryFn: () => listPendingStoryConcepts(),
  });

  const update = useMutation({
    mutationFn: (input: CurationUpdate) => updateStoryConceptCuration({ data: input }),
    onSuccess: () => {
      toast.success("Curation decision saved");
      void qc.invalidateQueries({ queryKey: ["admin-story-concepts"] });
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Curation update failed");
    },
  });

  if (query.isLoading) {
    return <p className="text-sm text-muted">Loading story concepts…</p>;
  }

  if (query.isError) {
    return (
      <div className="rounded-2xl border border-line bg-surface p-6 text-sm">
        Unable to load story concepts. Confirm migration is applied and you have staff access.
      </div>
    );
  }

  const concepts = query.data?.concepts ?? [];

  return (
    <section className="space-y-4">
      <div>
        <h3 className="font-display text-2xl font-semibold">Story / Concept curation</h3>
        <p className="mt-1 text-sm text-muted">
          Review submissions before any buyer or investor introduction. Nothing auto-publishes to Loop.
        </p>
      </div>

      {!concepts.length ? (
        <div className="rounded-2xl border border-dashed border-line p-6 text-sm text-muted">
          No concepts in queue.
        </div>
      ) : (
        <div className="space-y-3">
          {concepts.map((concept) => (
            <StoryConceptRow
              key={concept.id}
              concept={concept}
              busy={update.isPending}
              onUpdate={(input) => update.mutate(input)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function StoryConceptRow({
  concept,
  busy,
  onUpdate,
}: {
  concept: PendingConcept;
  busy: boolean;
  onUpdate: (input: CurationUpdate) => void;
}) {
  const [adminNotes, setAdminNotes] = useState(concept.admin_notes ?? "");
  const canSubmitDecision = adminNotes.trim().length >= 8;

  const save = (status: CurationStatus) => {
    onUpdate({ id: concept.id, status, adminNotes: adminNotes.trim() });
  };

  return (
    <article className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <p className="font-medium">{concept.titleName ?? "Untitled"}</p>
          <p className="mt-1 text-xs text-muted">
            {STATUS_LABEL[concept.curation_status] ?? concept.curation_status}
            {concept.created_at ? ` · ${new Date(concept.created_at).toLocaleDateString()}` : ""}
          </p>
          {concept.logline ? (
            <p className="mt-3 text-sm leading-relaxed text-fg/90">{concept.logline}</p>
          ) : null}
          {concept.genre?.length ? (
            <p className="mt-2 text-xs text-muted">{concept.genre.join(" · ")}</p>
          ) : null}
        </div>
        <Link
          to="/title/$id"
          params={{ id: concept.title_id }}
          className="shrink-0 rounded-full border border-line px-3.5 py-1.5 text-xs text-muted hover:border-line-strong hover:text-fg"
        >
          Open title
        </Link>
      </div>

      {concept.curation_status !== "INTRODUCED_TO_BUYERS" ? (
        <div className="mt-4 space-y-2">
          <label className="block text-xs font-medium text-muted">
            Decision note (required; at least 8 characters)
            <textarea
              value={adminNotes}
              onChange={(event) => setAdminNotes(event.target.value)}
              minLength={8}
              maxLength={2000}
              rows={2}
              className="mt-1 w-full rounded-xl border border-line bg-elevated px-3 py-2 text-sm text-fg"
              placeholder="Record the reason and evidence for this curation decision"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            {concept.curation_status === "PENDING" && (
              <Button size="sm" disabled={busy || !canSubmitDecision} onClick={() => save("UNDER_REVIEW")}>
                Start review
              </Button>
            )}
            {(concept.curation_status === "PENDING" || concept.curation_status === "UNDER_REVIEW") && (
              <>
                <Button size="sm" disabled={busy || !canSubmitDecision} onClick={() => save("APPROVED")}>
                  Approve
                </Button>
                <Button size="sm" variant="outline" disabled={busy || !canSubmitDecision} onClick={() => save("REJECTED")}>
                  Reject
                </Button>
              </>
            )}
            {concept.curation_status === "APPROVED" && (
              <Button size="sm" disabled={busy || !canSubmitDecision} onClick={() => save("INTRODUCED_TO_BUYERS")}>
                Introduce to buyers / investors
              </Button>
            )}
          </div>
        </div>
      ) : null}
    </article>
  );
}
