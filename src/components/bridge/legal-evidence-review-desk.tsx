import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { listTitles } from "@/lib/bridge/titles";
import { getTitleWorkflow } from "@/lib/bridge/workflow";
import { reviewLegalEvidence } from "@/lib/bridge/legal-evidence-review";

/** Dedicated, Legal-Reviewer-only evidence decision workstation. */
export function LegalEvidenceReviewDesk() {
  const qc = useQueryClient();
  const titlesQ = useQuery({ queryKey: ["legal-review-titles"], queryFn: () => listTitles() });
  const titles = titlesQ.data?.titles ?? [];
  const workflows = useQueries({
    queries: titles.map((title) => ({
      queryKey: ["legal-evidence-workflow", title.id],
      queryFn: () => getTitleWorkflow({ data: { titleId: title.id } }),
      enabled: Boolean(title.id),
      retry: 1,
    })),
  });
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const mutation = useMutation({
    mutationFn: (input: { titleId: string; documentId: string; decision: "ACCEPTED_AS_EVIDENCE" | "REQUEST_CHANGES" | "REJECTED_AS_EVIDENCE" }) =>
      reviewLegalEvidence({ data: { ...input, sourceKind: "creator_document", reason: reasons[input.documentId] ?? "" } }),
    onSuccess: (_result, input) => {
      toast.success("Evidence review recorded. Rights and publication remain unchanged.");
      setReasons((current) => ({ ...current, [input.documentId]: "" }));
      void qc.invalidateQueries({ queryKey: ["legal-evidence-workflow", input.titleId] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Evidence review failed"),
  });

  if (titlesQ.isPending) return <p className="text-sm text-muted">Loading Legal Review queue…</p>;
  if (titlesQ.isError) return <p role="alert" className="text-sm">Legal Review queue unavailable. No empty queue is assumed.</p>;

  return (
    <section className="space-y-5">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wider text-accent">Independent reviewer workstation</p>
        <h2 className="mt-1 font-display text-2xl font-semibold">Legal Evidence Review</h2>
        <p className="mt-2 text-sm text-muted">Review title-linked verified evidence only. Decisions are append-only and do not approve rights, accept licences, or authorize publication.</p>
      </header>
      {titles.map((title, index) => {
        const workflow = workflows[index];
        const documents = workflow.data?.documents ?? [];
        const pending = documents;
        return (
          <article key={title.id} className="space-y-3 rounded-2xl border border-line bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><h3 className="font-semibold">{title.name}</h3><p className="text-xs text-muted">{title.language} · {title.status.replaceAll("_", " ")}</p></div>
              <span className="text-xs text-muted">{workflow.isPending ? "Loading evidence…" : workflow.isError ? "Evidence unavailable" : documents.length + " linked documents"}</span>
            </div>
            {workflow.isError ? <p role="alert" className="text-xs text-muted">Evidence could not be loaded. No review action is available.</p> : null}
            {!workflow.isPending && !workflow.isError && documents.length === 0 ? <p className="text-xs text-muted">No title-linked creator documents found.</p> : null}
            {pending.map((doc: any) => (
              <div key={doc.document_id} className="space-y-2 rounded-xl border border-line p-3">
                <div className="flex flex-wrap justify-between gap-2">
                  <div><p className="text-sm font-medium">{doc.file_name}</p><p className="text-xs text-muted">{doc.document_type} · {doc.evidence_type} · {doc.status}</p></div>
                  <span className="text-xs text-muted">{doc.legal_review_decision ?? "PENDING REVIEW"}</span>
                </div>
                {doc.legal_review_decision ? <p className="text-xs text-muted">Previous decision: {doc.legal_review_decision} · {doc.legal_reviewed_at ? new Date(doc.legal_reviewed_at).toLocaleString() : "timestamp unavailable"}</p> : null}
                <label className="block space-y-1 text-xs text-muted">
                  Review reason (required)
                  <textarea value={reasons[doc.document_id] ?? ""} onChange={(event) => setReasons((current) => ({ ...current, [doc.document_id]: event.target.value }))} minLength={8} maxLength={2000} rows={2} className="w-full rounded-lg border border-line bg-elevated p-2 text-fg" placeholder="Record the evidence-specific basis for this decision." />
                </label>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={mutation.isPending || (reasons[doc.document_id] ?? "").trim().length < 8 || doc.status !== "VERIFIED" || Boolean(doc.revoked_at) || doc.legal_review_decision === "ACCEPTED_AS_EVIDENCE" || doc.legal_review_decision === "REJECTED_AS_EVIDENCE"} onClick={() => mutation.mutate({ titleId: title.id, documentId: doc.document_id, decision: "ACCEPTED_AS_EVIDENCE" })}>Accept evidence</Button>
                  <Button size="sm" variant="outline" disabled={mutation.isPending || (reasons[doc.document_id] ?? "").trim().length < 8 || doc.legal_review_decision === "ACCEPTED_AS_EVIDENCE" || doc.legal_review_decision === "REJECTED_AS_EVIDENCE"} onClick={() => mutation.mutate({ titleId: title.id, documentId: doc.document_id, decision: "REQUEST_CHANGES" })}>Request changes</Button>
                  <Button size="sm" variant="outline" disabled={mutation.isPending || (reasons[doc.document_id] ?? "").trim().length < 8 || doc.legal_review_decision === "ACCEPTED_AS_EVIDENCE" || doc.legal_review_decision === "REJECTED_AS_EVIDENCE"} onClick={() => mutation.mutate({ titleId: title.id, documentId: doc.document_id, decision: "REJECTED_AS_EVIDENCE" })}>Reject evidence</Button>
                </div>
                {doc.legal_reviewed_at ? <p className="text-xs text-muted">Latest decision recorded: {new Date(doc.legal_reviewed_at).toLocaleString()}</p> : null}
              </div>
            ))}
          </article>
        );
      })}
      <p className="text-xs text-muted">This workstation records evidence decisions only. Separate owner acceptance, signed agreements, rights-scope approval, licensing, QC, destination certification and Founder authorization remain independent gates.</p>
    </section>
  );
}
