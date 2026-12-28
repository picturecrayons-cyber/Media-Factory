import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import type { BridgeActor } from "@/lib/bridge/session";
import {
  listMyOwnerSubmissions,
  saveOwnerSubmissionDraft,
  submitOwnerSubmission,
} from "@/lib/bridge/owner-submissions";
import { SUBMISSION_NOT_APPROVAL_COPY } from "@/lib/bridge/submission-receipt";
import { TitleList } from "./title-desk";
import { MyChannelStatus } from "./my-channel-status";
import { MyStoryConcepts } from "./my-story-concepts";

const STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft — not submitted yet",
  SUBMITTED: "Submitted — with Bridge for intake review",
  NEEDS_CORRECTION: "Correction requested — fix and resubmit",
  ACCEPTED_INTAKE: "Intake accepted — next steps in your title workspace",
};

/**
 * One My Submissions surface for Creator and Studio (composition of the
 * existing title list, channel status and story concepts, plus owner
 * submission drafts/receipts). Section details save independently against
 * the existing owner-submission record; resume = reopen the draft here or
 * continue in the title workspace.
 */
export function MySubmissions({ actor }: { actor: BridgeActor }) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["my-owner-submissions", actor.userId],
    queryFn: () => listMyOwnerSubmissions(),
    retry: 1,
  });
  const [drafts, setDrafts] = useState<Record<string, { castCrew: string; legalDocumentsNote: string }>>({});
  const save = useMutation({
    mutationFn: (input: { titleId: string; castCrew: string; legalDocumentsNote: string }) =>
      saveOwnerSubmissionDraft({ data: { titleId: input.titleId, details: { castCrew: input.castCrew, legalDocumentsNote: input.legalDocumentsNote } } }),
    onSuccess: () => { toast("Draft saved"); void qc.invalidateQueries({ queryKey: ["my-owner-submissions"] }); },
    onError: (e) => toast(e instanceof Error ? e.message : "Could not save draft"),
  });
  const submit = useMutation({
    mutationFn: (titleId: string) => submitOwnerSubmission({ data: { titleId, confirm: true } }),
    onSuccess: (r) => { toast(`Submitted. Receipt ${r.receiptReference}`); void qc.invalidateQueries({ queryKey: ["my-owner-submissions"] }); },
    onError: (e) => toast(e instanceof Error ? e.message : "Could not submit"),
  });
  const submissions = query.data?.submissions ?? [];
  return (
    <div className="space-y-6">
      <p className="rounded-xl border border-line bg-surface p-4 text-sm text-muted">{SUBMISSION_NOT_APPROVAL_COPY}</p>
      {submissions.length ? (
        <section aria-label="Submission drafts and receipts" className="space-y-3">
          <h3 className="font-display text-lg font-semibold">Drafts, status &amp; receipts</h3>
          {submissions.map((s) => {
            const local = drafts[s.titleId] ?? {
              castCrew: s.details.castCrew ?? "",
              legalDocumentsNote: s.details.legalDocumentsNote ?? "",
            };
            const editable = s.status === "DRAFT" || s.status === "NEEDS_CORRECTION";
            return (
              <article key={s.titleId} className="space-y-3 rounded-2xl border border-line bg-surface p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">{s.name}</p>
                    <p className="text-xs text-muted">
                      {STATUS_LABEL[s.status] ?? s.status} · Receipt {s.receiptReference}
                      {s.submittedAt ? ` · Submitted ${new Date(s.submittedAt).toLocaleString()}` : ""}
                    </p>
                  </div>
                  <Link to="/title/$id" params={{ id: s.titleId }} className="text-sm font-semibold text-accent hover:underline">
                    {editable ? "Continue submission →" : "Open title →"}
                  </Link>
                </div>
                {editable ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="text-sm">
                      Cast &amp; Crew
                      <textarea rows={3} maxLength={4000} value={local.castCrew}
                        onChange={(e) => setDrafts({ ...drafts, [s.titleId]: { ...local, castCrew: e.target.value } })}
                        placeholder="Director, producer, cast — one per line"
                        className="mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2" />
                    </label>
                    <label className="text-sm">
                      Legal Documents
                      <textarea rows={3} maxLength={4000} value={local.legalDocumentsNote}
                        onChange={(e) => setDrafts({ ...drafts, [s.titleId]: { ...local, legalDocumentsNote: e.target.value } })}
                        placeholder="Agreement / chain-of-title documents you will share with Bridge"
                        className="mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2" />
                    </label>
                    <div className="flex flex-wrap gap-2 sm:col-span-2">
                      <button type="button" disabled={save.isPending}
                        onClick={() => save.mutate({ titleId: s.titleId, ...local })}
                        className="rounded-full border border-line px-4 py-2 text-sm font-semibold">
                        Save draft sections
                      </button>
                      <button type="button" disabled={submit.isPending}
                        onClick={() => { if (window.confirm("Submit these details to Bridge for intake review? This is not QC, legal or rights approval, and not Loop publication.")) submit.mutate(s.titleId); }}
                        className="rounded-full bg-fg px-4 py-2 text-sm font-semibold text-bg">
                        Submit for intake review
                      </button>
                    </div>
                  </div>
                ) : null}
              </article>
            );
          })}
        </section>
      ) : null}
      <TitleList empty="No finished films submitted yet." actor={actor} />
      <MyChannelStatus actor={actor} />
      <MyStoryConcepts actor={actor} />
    </div>
  );
}
