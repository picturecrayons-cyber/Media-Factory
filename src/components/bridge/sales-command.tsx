import { useQuery } from "@tanstack/react-query";
import { hierarchy } from "@/components/bridge/ia-clarity";
import { listBusinessEnquiries } from "@/lib/bridge/business-enquiries";
import { listChannelBoard } from "@/lib/bridge/channel-listings";
import { getLoopBusiness } from "@/lib/bridge/loop-business";
import { loopStuckCounts } from "@/lib/bridge/loop-business-stuck";
import {
  buildSalesChannels,
  enquiryTypeLabel,
  formatInr,
  summarizeEnquiries,
  summarizeStoryPayments,
  waitingLabel,
  type SalesEnquiry,
} from "@/lib/bridge/sales-command";
import { listPendingStoryConcepts, listStoryConceptPayments } from "@/lib/bridge/story-concept-api";

/**
 * Sales Command — the Super Admin dashboard front (founder 2026-12-27).
 * One screen answers: money in, leads waiting, who to contact today,
 * and the next action per revenue channel. Desks stay one tap below;
 * nothing here invents a price, target or count — every figure is a
 * live record from Loop Business, business enquiries or story payments.
 * A failed list shows "unavailable", never a fake zero.
 */

type FilmInput = { id: string; name: string };
type PublicationInput = {
  id: string;
  slug: string;
  ready: boolean;
  publication?: { published?: boolean } | null;
  blockers: string[];
};

function withTimeout<T>(fn: () => Promise<T>, ms = 8000): Promise<T> {
  return Promise.race([
    fn(),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("check timed out")), ms)),
  ]);
}

const STAGE_LABELS = [
  ["NEW", "New"],
  ["IN_REVIEW", "In review"],
  ["QUALIFIED", "Qualified"],
  ["CLOSED", "Closed"],
] as const;

export function SalesCommand({ titles, publications }: { titles: FilmInput[]; publications: PublicationInput[] }) {
  const loopQ = useQuery({
    queryKey: ["loop-business"],
    queryFn: () => withTimeout(() => getLoopBusiness()),
    retry: false,
    staleTime: 30_000,
  });
  const enquiriesQ = useQuery({
    queryKey: ["bridge-business-enquiries"],
    queryFn: () => withTimeout(() => listBusinessEnquiries()),
    retry: false,
    staleTime: 30_000,
  });
  const storyPaymentsQ = useQuery({
    queryKey: ["admin-story-concept-payments"],
    queryFn: () => withTimeout(() => listStoryConceptPayments()),
    retry: false,
    staleTime: 30_000,
  });
  const channelQ = useQuery({
    queryKey: ["channel-board"],
    queryFn: () => withTimeout(() => listChannelBoard()),
    retry: false,
    staleTime: 30_000,
  });
  const storyPendingQ = useQuery({
    queryKey: ["next-actions-story"],
    queryFn: () => withTimeout(() => listPendingStoryConcepts()),
    retry: false,
    staleTime: 30_000,
  });

  const loop = loopQ.data ?? null;
  const stuck = loop ? loopStuckCounts(loop.users) : null;
  const pipeline = summarizeEnquiries((enquiriesQ.data?.enquiries ?? []) as SalesEnquiry[]);
  const story = summarizeStoryPayments(storyPaymentsQ.data?.payments ?? []);
  const storyPendingReview = (storyPendingQ.data?.concepts ?? []).filter(
    (c: { curation_status: string }) => c.curation_status === "PENDING" || c.curation_status === "UNDER_REVIEW",
  ).length;
  const liveFilms = publications.filter((item) => item.publication?.published).length;
  const blocked = publications.filter((item) => !item.publication?.published);
  const channels = buildSalesChannels({
    loop: loop && stuck
      ? {
          rentals: loop.totals.rentals,
          activeSubscribers: loop.totals.activeSubscribers,
          users: loop.totals.users,
          waitingAtPlan: stuck.waitingAtPlan,
          planNoRent: stuck.planNoRent,
        }
      : null,
    pipeline,
    story,
    storyPendingReview,
    blockedFilms: blocked.length,
    liveFilms,
    channelAccessPending: (channelQ.data?.accessRequests ?? []).filter(
      (r: { status: string }) => r.status === "pending",
    ).length,
    channelEnquiriesOpen: (channelQ.data?.enquiries ?? []).filter(
      (e: { status: string }) => e.status !== "closed",
    ).length,
  });
  const moneyPaise = (loop?.totals.totalRevenuePaise ?? 0) + story.capturedPaise;
  const moneyKnown = Boolean(loop) || storyPaymentsQ.isSuccess;
  const todayCount =
    pipeline.byStage.NEW +
    pipeline.byStage.QUALIFIED +
    (stuck?.waitingAtPlan ?? 0) +
    story.paidAwaitingSubmission +
    (channelQ.data?.accessRequests ?? []).filter((r: { status: string }) => r.status === "pending").length;

  return (
    <div className="space-y-4">
      {/* Money first */}
      <section aria-label="Sales command" className="rounded-2xl border border-accent/40 bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <span>
            <span className={hierarchy.label}>Sales command</span>
            <h2 className="mt-1 font-display text-2xl font-semibold">
              {moneyKnown ? `${formatInr(moneyPaise)} in` : "Money check unavailable"}
            </h2>
            <p className="mt-1 text-sm text-muted">
              {loop
                ? `Loop ${formatInr(loop.totals.totalRevenuePaise)} gross · ${loop.totals.rentals} fulfilled rentals · ${loop.totals.activeSubscribers} active plans${(loop.totals.unfulfilledCapturedRentals ?? 0) > 0 ? ` · ${loop.totals.unfulfilledCapturedRentals} captured rentals awaiting access review` : ""}${(loop.totals.legacyPlanRevenuePaise ?? 0) > 0 ? ` · legacy pass ${formatInr(loop.totals.legacyPlanRevenuePaise ?? 0)} (no access)` : ""}`
                : "Loop figures unavailable right now"}
              {storyPaymentsQ.isSuccess ? ` · Story ${formatInr(story.capturedPaise)} captured (recent 100)` : ""}
            </p>
          </span>
          <span className="rounded-full border border-line px-3 py-1 text-xs font-semibold">
            {todayCount > 0 ? `${todayCount} to act on today` : "Nothing waiting today"}
          </span>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
          <Stat label="Open leads" value={enquiriesQ.isSuccess ? String(pipeline.open) : "—"} detail={enquiriesQ.isSuccess ? `${pipeline.byStage.NEW} new · ${pipeline.byStage.QUALIFIED} qualified` : "enquiries unavailable"} />
          <Stat label="Loop users" value={loop ? String(loop.totals.users) : "—"} detail={stuck ? `${stuck.waitingAtPlan} waiting at plan step` : "Loop unavailable"} />
          <Stat label="Story paid" value={storyPaymentsQ.isSuccess ? String(story.capturedCount) : "—"} detail={story.paidAwaitingSubmission > 0 ? `${story.paidAwaitingSubmission} paid, not submitted` : `${storyPendingReview} waiting review`} />
          <Stat label="Films live" value={String(liveFilms)} detail={blocked.length ? `${blocked.length} production films blocked by gates` : "production slate clear"} />
        </div>
      </section>

      {/* Pipeline + hot leads */}
      <section aria-label="Sales pipeline" className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>
            <span className={hierarchy.label}>Pipeline</span>
            <h3 className="font-display text-lg font-semibold">Leads by stage — contact qualified and oldest first</h3>
          </span>
          <a href="/admin/enquiries" className={hierarchy.secondary}>Open enquiries →</a>
        </div>
        {enquiriesQ.isPending ? (
          <p className="mt-3 text-sm text-muted">Loading leads…</p>
        ) : enquiriesQ.isError ? (
          <p role="alert" className="mt-3 text-sm text-accent">
            Enquiries unavailable right now — pipeline not shown, no figure invented.{" "}
            <button type="button" className="font-semibold underline" onClick={() => void enquiriesQ.refetch()}>Check again</button>
          </p>
        ) : (
          <>
            <div className="mt-4 space-y-2">
              {STAGE_LABELS.map(([stage, label]) => {
                const count = pipeline.byStage[stage];
                const width = pipeline.total > 0 ? Math.max(count > 0 ? 6 : 0, Math.round((count / pipeline.total) * 100)) : 0;
                return (
                  <div key={stage} className="flex items-center gap-3 text-sm">
                    <span className="w-24 shrink-0 text-muted">{label}</span>
                    <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-line/60">
                      <span className="block h-full rounded-full bg-accent" style={{ width: `${width}%` }} />
                    </span>
                    <span className="w-8 shrink-0 text-right font-semibold tabular-nums">{count}</span>
                  </div>
                );
              })}
            </div>
            {pipeline.openByType.length > 0 ? (
              <p className="mt-3 text-xs text-muted">
                Open by type: {pipeline.openByType.map((t) => `${t.label} ${t.count}`).join(" · ")} · latest 250 enquiries
              </p>
            ) : null}
            {pipeline.hotLeads.length > 0 ? (
              <ol className="mt-4 space-y-2">
                {pipeline.hotLeads.map((lead, index) => (
                  <li key={lead.id} className="flex flex-col gap-1 rounded-xl border border-line bg-bg px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                    <span className="min-w-0 text-sm">
                      <strong>{index + 1}. {lead.contact_name}</strong>
                      {lead.company_name ? <span className="text-muted"> · {lead.company_name}</span> : null}
                      <span className="block text-xs text-muted">
                        {enquiryTypeLabel(lead.enquiry_type)} · {lead.status.replaceAll("_", " ").toLowerCase()} · {waitingLabel(lead.created_at)}
                        {lead.country ? ` · ${lead.country}` : ""}
                      </span>
                    </span>
                    <a href="/admin/enquiries" className={index === 0 ? hierarchy.primary : hierarchy.secondary}>
                      Reply first →
                    </a>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-4 text-sm text-muted">
                No open leads. Next lead comes from sharing: buyers page, services page, story page, partner channels.
              </p>
            )}
          </>
        )}
      </section>

      {/* Revenue channels — one action each */}
      <section aria-label="Revenue channels" className="space-y-3">
        <span>
          <span className={hierarchy.label}>Revenue channels</span>
          <h3 className="font-display text-lg font-semibold">Every channel, one next action</h3>
        </span>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {channels.map((channel) => (
            <article key={channel.id} className={channel.hot ? "rounded-2xl border-2 border-accent/60 bg-surface p-4" : "rounded-2xl border border-line bg-surface p-4"}>
              <p className="flex items-center justify-between gap-2 font-semibold">
                {channel.title}
                {channel.hot ? <span className="rounded-full bg-accent px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-accent-fg">Act today</span> : null}
              </p>
              <p className="mt-1 text-sm text-muted">{channel.line}</p>
              <p className="mt-2 text-sm">{channel.action}</p>
              <a href={channel.href} className={`${channel.hot ? hierarchy.primary : hierarchy.secondary} mt-3`}>
                {channel.button} →
              </a>
            </article>
          ))}
        </div>
        {blocked.length > 0 ? (
          <p className="text-xs text-muted">
            Blocked films: {blocked.map((item) => titles.find((t) => t.id === item.id)?.name ?? item.slug).join(" · ")} — legal/rights gates stay genuine; clearing them is catalogue revenue waiting.
          </p>
        ) : null}
      </section>
    </div>
  );
}

function Stat({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="rounded-xl border border-line bg-bg p-3">
      <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      <p className="mt-0.5 text-xs text-muted">{detail}</p>
    </div>
  );
}
