import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  getOwnerSubmissionReadiness,
  listMyOwnerSubmissionStatuses,
  submitTitleToBridgeAdmin,
} from "@/lib/bridge/owner-submission-intake";
import type { BridgeActor } from "@/lib/bridge/session";

export function OwnerSubmissionDesk({ actor, titleId }: { actor: BridgeActor; titleId: string }) {
  const isOwnerAccount =
    !actor.internalRole &&
    (actor.accountType === "independent_creator" || actor.accountType === "studio");
  const queryClient = useQueryClient();
  const readiness = useQuery({
    queryKey: ["owner-submission-readiness", titleId, actor.userId],
    queryFn: () => getOwnerSubmissionReadiness({ data: { titleId } }),
    enabled: isOwnerAccount,
  });
  const statuses = useQuery({
    queryKey: ["my-owner-submission-statuses", actor.userId],
    queryFn: () => listMyOwnerSubmissionStatuses(),
    enabled: isOwnerAccount,
  });
  const submit = useMutation({
    mutationFn: () => submitTitleToBridgeAdmin({ data: { titleId } }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["owner-submission-readiness", titleId] }),
        queryClient.invalidateQueries({ queryKey: ["my-owner-submission-statuses", actor.userId] }),
      ]);
    },
  });

  if (!isOwnerAccount) return null;
  const submission = statuses.data?.submissions?.find((item: any) => item.title_id === titleId);
  const canSubmit = readiness.data?.canSubmit === true;

  return (
    <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-accent">Owner intake</p>
          <h2 className="mt-1 font-display text-xl font-semibold">Submit to Bridge</h2>
          <p className="mt-1 text-sm text-muted">
            Owner submission is separate from the title workflow. Submission does not approve QC, Rights, Legal, Licensing or Loop publication.
          </p>
        </div>
        <span className="rounded-full border border-line px-3 py-1 text-xs font-semibold">
          {submission?.submission_status ?? "NOT SUBMITTED"}
        </span>
      </div>
      {readiness.isLoading || statuses.isLoading ? (
        <p className="mt-4 text-sm text-muted">Checking owner authority and verified package assets…</p>
      ) : readiness.isError || statuses.isError ? (
        <p role="alert" className="mt-4 text-sm text-muted">
          Owner submission readiness could not be verified. Submission remains blocked.
        </p>
      ) : (
        <>
          <div className="mt-4 grid gap-2 text-xs sm:grid-cols-2">
            <p>Canonical title workflow: <strong>{readiness.data?.titleStatus ?? "NOT VERIFIED"}</strong></p>
            <p>Owner submission: <strong>{submission?.submission_status ?? "NO RECORD"}</strong></p>
            <p>Master: {readiness.data?.masterVerified ? "Verified" : "Not verified"}</p>
            <p>Vertical poster: {readiness.data?.verticalPosterVerified ? "Verified" : "Not verified"}</p>
            <p>Horizontal artwork: {readiness.data?.horizontalArtworkVerified ? "Verified" : "Not verified"}</p>
            <p>Thumbnail: {readiness.data?.thumbnailVerified ? "Verified" : "Not verified"}</p>
          </div>
          {!canSubmit && readiness.data?.blockers?.length ? (
            <ul className="mt-4 list-disc space-y-1 pl-5 text-xs text-muted">
              {readiness.data.blockers.map((blocker: string) => <li key={blocker}>{blocker}</li>)}
            </ul>
          ) : null}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button
              disabled={!canSubmit || submit.isPending || submission?.submission_status === "SUBMITTED" || submission?.submission_status === "ACCEPTED_INTAKE"}
              onClick={() => submit.mutate()}
            >
              {submit.isPending ? "Submitting…" : "Submit to Bridge"}
            </Button>
            <span className="text-xs text-muted">
              {canSubmit ? "Verified owner authority and all four required assets are present." : "Submission is blocked until every required condition is verified."}
            </span>
          </div>
          {submit.isError ? <p role="alert" className="mt-3 text-sm text-muted">Submission failed: {submit.error instanceof Error ? submit.error.message : "Please retry after refreshing."}</p> : null}
        </>
      )}
    </section>
  );
}
