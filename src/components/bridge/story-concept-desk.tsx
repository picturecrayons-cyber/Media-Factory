import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  listNetworkCurationQueue,
  updateNetworkSubmissionStatus,
  type NetworkSubmissionStatus,
} from "@/lib/bridge/network-submissions";
import {
  getNetworkSubmissionPdfDownload,
  listNetworkSubmissionDocumentsForReview,
  reviewNetworkSubmissionPdf,
} from "@/lib/bridge/network-submission-documents";

const LABEL: Record<string, string> = {
  SUBMITTED: "Submitted",
  UNDER_REVIEW: "Under review",
  ACTION_REQUIRED: "Action required",
  RESUBMITTED: "Resubmitted",
  ACCEPTED_FOR_CONSIDERATION: "Accepted for consideration",
  NOT_SELECTED: "Not selected",
};

function SubmissionDocuments({ submissionId }: { submissionId: string }) {
  const qc = useQueryClient();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const query = useQuery({
    queryKey: ["admin-network-submission-documents", submissionId],
    queryFn: () => listNetworkSubmissionDocumentsForReview({ data: { submissionId } }),
  });
  const review = useMutation({
    mutationFn: (input: { documentId: string; decision: "VERIFIED" | "REJECTED"; note?: string }) =>
      reviewNetworkSubmissionPdf({ data: input }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin-network-submission-documents", submissionId] });
      void qc.invalidateQueries({ queryKey: ["admin-network-submissions"] });
    },
  });

  if (query.isLoading) return <p className="text-xs text-muted">Loading private documents…</p>;
  if (query.isError) return <p role="alert" className="text-xs text-accent">Unable to load private documents.</p>;
  const documents = query.data?.documents ?? [];
  if (!documents.length) return <p className="text-xs text-muted">No PDF documents attached.</p>;

  return (
    <div className="space-y-2 rounded-xl border border-line p-3">
      <p className="text-xs font-semibold">Private PDF documents · malware scan and manual review</p>
      {documents.map((doc) => (
        <div key={doc.id} className="rounded-lg bg-elevated p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="break-all text-sm font-medium">{doc.original_name}</p>
              <p className="text-xs text-muted">
                {(doc.byte_size / 1024 / 1024).toFixed(1)} MB · SHA-256 {doc.sha256 ? doc.sha256.slice(0, 16) + "…" : "pending"} · Malware scan: {doc.malware_scan_status}{doc.malware_scan_provider ? ` · ${doc.malware_scan_provider}` : ""} · Review: {doc.verification_status}
              </p>
            </div>
            <Button size="sm" variant="outline" disabled={doc.malware_scan_status !== "CLEAN"} onClick={async () => {
              try {
                const result = await getNetworkSubmissionPdfDownload({ data: { documentId: doc.id } });
                window.open(result.downloadUrl, "_blank", "noopener,noreferrer");
              } catch (error) {
                console.error("Private PDF download failed", error);
              }
            }}>Open PDF</Button>
          </div>
          {doc.verification_status === "PENDING" ? (
            <>
              <textarea
                value={notes[doc.id] ?? ""}
                onChange={(event) => setNotes((current) => ({ ...current, [doc.id]: event.target.value }))}
                rows={2}
                maxLength={2000}
                placeholder="Required reason when rejecting"
                className="mt-2 w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm"
              />
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" disabled={review.isPending} onClick={() => review.mutate({ documentId: doc.id, decision: "VERIFIED", note: notes[doc.id] })}>Mark reviewed & verified</Button>
                <Button size="sm" variant="outline" disabled={review.isPending || !(notes[doc.id] ?? "").trim()} onClick={() => review.mutate({ documentId: doc.id, decision: "REJECTED", note: notes[doc.id] })}>Reject document</Button>
              </div>
            </>
          ) : doc.review_note ? <p className="mt-2 text-xs text-muted">Review note: {doc.review_note}</p> : null}
        </div>
      ))}
      {review.isError ? <p role="alert" className="text-xs text-accent">{String(review.error)}</p> : null}
      <p className="text-xs text-muted">Only open documents with a CLEAN automated scan result. After opening, complete the separate manual content review. An unconfigured or failed scanner blocks download and verification.</p>
    </div>
  );
}

export function StoryConceptDesk() {
  const qc = useQueryClient();
  const [reason, setReason] = useState<Record<string, string>>({});
  const query = useQuery({
    queryKey: ["admin-network-submissions"],
    queryFn: () => listNetworkCurationQueue(),
  });
  const update = useMutation({
    mutationFn: (input: { submissionId: string; status: NetworkSubmissionStatus; reason?: string }) =>
      updateNetworkSubmissionStatus({ data: input }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin-network-submissions"] });
    },
  });

  if (query.isLoading) return <p className="text-sm text-muted">Loading Network submissions…</p>;
  if (query.isError) {
    return <div role="alert" className="rounded-2xl border border-line bg-surface p-6 text-sm">
      Unable to load Network submissions. Confirm the Preview migration and Super Admin access.
    </div>;
  }

  const submissions = query.data?.submissions ?? [];
  return (
    <section className="space-y-4">
      <div>
        <h3 className="font-display text-2xl font-semibold">Network · Story & Concept Submissions</h3>
        <p className="mt-1 text-sm text-muted">
          Review private submissions and record audited decisions. Acceptance is for development consideration only;
          it does not grant rights, approve production, accept a buyer deal or publish to Loop.
        </p>
      </div>
      {!submissions.length ? (
        <div className="rounded-2xl border border-dashed border-line p-6 text-sm text-muted">
          No submissions are currently ready for curation.
        </div>
      ) : submissions.map((item) => (
        <article key={item.id} className="space-y-3 rounded-2xl border border-line bg-surface p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h4 className="font-semibold">{item.title_name}</h4>
              <p className="mt-1 text-xs text-muted">
                {LABEL[item.network_submission_status] ?? item.network_submission_status}
                {item.submission_reference ? " · " + item.submission_reference : ""}
              </p>
            </div>
            <span className="text-xs text-muted">
              {item.payment_verified_at ? "Payment verified" : "Payment not verified"}
            </span>
          </div>
          <SubmissionDocuments submissionId={item.id} />
          <label className="block text-xs text-muted">
            Reviewer note / reason
            <textarea
              value={reason[item.id] ?? ""}
              onChange={(event) => setReason((current) => ({ ...current, [item.id]: event.target.value }))}
              rows={2}
              maxLength={2000}
              className="mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2 text-sm text-fg"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            {item.network_submission_status === "SUBMITTED" ? (
              <Button size="sm" disabled={update.isPending} onClick={() => update.mutate({ submissionId: item.id, status: "UNDER_REVIEW" })}>Start review</Button>
            ) : null}
            {["SUBMITTED", "UNDER_REVIEW", "RESUBMITTED"].includes(item.network_submission_status) ? (
              <>
                <Button size="sm" variant="outline" disabled={update.isPending || !(reason[item.id] ?? "").trim()} onClick={() => update.mutate({ submissionId: item.id, status: "ACTION_REQUIRED", reason: reason[item.id] })}>Request changes</Button>
                <Button size="sm" disabled={update.isPending} onClick={() => update.mutate({ submissionId: item.id, status: "ACCEPTED_FOR_CONSIDERATION" })}>Accept for consideration</Button>
                <Button size="sm" variant="outline" disabled={update.isPending || !(reason[item.id] ?? "").trim()} onClick={() => update.mutate({ submissionId: item.id, status: "NOT_SELECTED", reason: reason[item.id] })}>Not selected</Button>
              </>
            ) : null}
          </div>
          {update.isError ? <p role="alert" className="text-xs text-accent">{String(update.error)}</p> : null}
        </article>
      ))}
    </section>
  );
}
