import { useQuery, useQueryClient } from "@tanstack/react-query";
import { buildNextActions } from "@/lib/bridge/next-actions";
import { ActorBadge, FlowBadge, hierarchy } from "@/components/bridge/ia-clarity";
import { listPendingStoryConcepts, listStoryConceptPayments } from "@/lib/bridge/story-concept-api";
import { listBusinessEnquiries } from "@/lib/bridge/business-enquiries";
import { listOrganizationVerificationQueue } from "@/lib/bridge/organization-profile-api";
import { getStoryCreditsMigrationStatus } from "@/lib/bridge/story-credits-migration";

/** One slow list must never block the whole queue: cap each check at 8s. */
function withTimeout<T>(fn: () => Promise<T>, ms = 8000): Promise<T> {
  return Promise.race([
    fn(),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("check timed out")), ms)),
  ]);
}

type TitleInput = {
  id: string;
  name: string;
  status: string;
  ready: boolean;
  published: boolean;
  blockers: string[];
};

/**
 * "Do next" — the first thing on the Super Admin home.
 * One prioritised list: what to do, why, and one button to the exact place.
 */
export function NextActionsPanel({
  titles,
  publishRequests,
  parentLoading = false,
  parentError = false,
}: {
  titles: TitleInput[];
  publishRequests: { titleId: string; titleName: string }[];
  parentLoading?: boolean;
  parentError?: boolean;
}) {
  const queryClient = useQueryClient();
  const storyQ = useQuery({ queryKey: ["next-actions-story"], queryFn: () => withTimeout(() => listPendingStoryConcepts()), retry: false, staleTime: 30_000, refetchInterval: 30_000 });
  const paymentsQ = useQuery({ queryKey: ["next-actions-story-payments"], queryFn: () => withTimeout(() => listStoryConceptPayments()), retry: false, staleTime: 30_000, refetchInterval: 30_000 });
  const enquiriesQ = useQuery({ queryKey: ["next-actions-enquiries"], queryFn: () => withTimeout(() => listBusinessEnquiries()), retry: false, staleTime: 30_000, refetchInterval: 30_000 });
  const orgQ = useQuery({ queryKey: ["organization-verification-queue"], queryFn: () => withTimeout(() => listOrganizationVerificationQueue()), retry: false, staleTime: 30_000, refetchInterval: 30_000 });
  const migrationQ = useQuery({ queryKey: ["migration-desk", "story-credits-migration"], queryFn: () => withTimeout(() => getStoryCreditsMigrationStatus()), retry: false, staleTime: 30_000, refetchInterval: 30_000 });

  const queries = [storyQ, paymentsQ, enquiriesQ, orgQ, migrationQ];
  const loading = parentLoading || queries.some((q) => q.isPending);
  const incomplete = parentError || queries.some((q) => q.isError);
  const actions = buildNextActions({
    publishRequests,
    titles,
    storyPending: (storyQ.data?.concepts ?? [])
      .filter((c) => c.curation_status === "PENDING" || c.curation_status === "UNDER_REVIEW" || c.curation_status === "APPROVED")
      .map((c) => ({ id: c.id, titleName: c.titleName, paid: Boolean(c.paymentId) })),
    storyPaymentsAwaitingSubmission: (paymentsQ.data?.payments ?? []).filter(
      (p) => p.creditStatus === "available" && !p.consumedConceptId,
    ).length,
    newEnquiries: (enquiriesQ.data?.enquiries ?? [])
      .filter((e: { status: string }) => e.status === "NEW")
      .map((e: { id: string; category: string; contact_name: string }) => ({
        id: e.id,
        category: e.category,
        contactName: e.contact_name,
      })),
    organisationQueueCount: orgQ.data?.enabled
      ? orgQ.data.queue.reduce(
          (n: number, entry: { documents?: { status: string }[] }) =>
            n + (entry.documents ?? []).filter((d) => d.status === "PENDING_REVIEW").length,
          0,
        ) + orgQ.data.orphanDocuments.filter((e: { document: { status: string } }) => e.document.status === "PENDING_REVIEW").length
      : 0,
    organisationEnabled: Boolean(orgQ.data?.enabled),
    storyMigrationApplied: migrationQ.data ? migrationQ.data.applied : null,
  });

  return (
    <section aria-label="Do next" className="space-y-3 rounded-2xl border border-accent/40 bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span><span className={hierarchy.label}>1 · Do next</span><h3 className="font-display text-lg font-semibold">First click is number 1</h3></span>
        <span className="rounded-full border border-line px-2.5 py-1 text-xs font-semibold">
          {loading ? "Checking…" : incomplete ? "Check incomplete" : actions.length ? `${actions.length} thing${actions.length === 1 ? "" : "s"} waiting` : "All caught up"}
        </span>
      </div>
      {loading && actions.length === 0 ? (
        <p className="text-sm text-muted">Checking what needs you…</p>
      ) : actions.length === 0 && !incomplete && !loading ? (
        <p className="text-sm text-muted">All caught up. Nothing needs your decision right now.</p>
      ) : (
        <ol className="space-y-2">
          {actions.slice(0, 1).map((action, index) => (
            <li
              key={action.id}
              className={index === 0
                ? "flex flex-col gap-2 rounded-xl border-2 border-accent/60 bg-bg p-4 sm:flex-row sm:items-center sm:justify-between"
                : "flex flex-col gap-1 rounded-xl border border-line bg-bg px-3 py-2 opacity-80 sm:flex-row sm:items-center sm:justify-between"}
            >
              <div className="min-w-0">
                <p className={index === 0 ? "text-base font-semibold" : "text-sm font-medium"}>
                  <span className="mr-2 text-accent">{index + 1}.</span>
                  {action.what}
                </p>
                {index === 0 ? <p className="mt-1 text-sm text-muted">{action.why}</p> : null}
                <p className="mt-2 flex flex-wrap gap-2"><ActorBadge actor={action.actor} />{index === 0 ? <FlowBadge stage={action.flow} /> : null}</p>
              </div>
              <a
                href={action.href}
                className={index === 0 ? hierarchy.primary : hierarchy.secondary}
              >
                {action.buttonLabel} →
              </a>
            </li>
          ))}
        </ol>
      )}
      {actions.length > 1 ? (
        <p className="text-xs text-muted">+{actions.length - 1} more waiting — open the matching workspace below. Only the highest-priority action is shown here.</p>
      ) : null}
      {incomplete ? (
        <p role="alert" className="text-xs text-accent">
          Some lists could not be checked just now, so this queue may be incomplete.{" "}
          <button type="button" className="font-semibold underline" onClick={() => { queries.forEach((q) => void q.refetch()); void queryClient.invalidateQueries({ queryKey: ["bridge-titles"] }); void queryClient.invalidateQueries({ queryKey: ["loop-publication-readiness"] }); void queryClient.invalidateQueries({ queryKey: ["loop-publish-requests"] }); }}>
            Check again
          </button>
        </p>
      ) : null}
    </section>
  );
}
