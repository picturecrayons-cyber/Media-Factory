// Sales Command derivations for the Super Admin dashboard (founder
// 2026-12-27): the dashboard was scattered desks; this turns the live
// enquiry / story-payment / Loop data Bridge already has into one
// revenue pipeline — money in, leads by stage, who to contact today.
// Pure functions only: no fetching, no invented prices or targets.
// Every number shown comes from a live record passed in by the caller.

export type EnquiryStage = "NEW" | "IN_REVIEW" | "QUALIFIED" | "CLOSED";

export interface SalesEnquiry {
  id: string;
  category: string;
  enquiry_type: string;
  contact_name: string;
  company_name?: string | null;
  country?: string | null;
  status: string;
  created_at: string;
}

export interface EnquiryPipeline {
  total: number;
  open: number;
  byStage: Record<EnquiryStage, number>;
  /** Open enquiries grouped by enquiry_type, biggest first. */
  openByType: Array<{ type: string; label: string; count: number }>;
  /** Oldest open leads first — the ones waiting longest get contacted first. */
  hotLeads: SalesEnquiry[];
}

const TYPE_LABELS: Record<string, string> = {
  FILM_SUBMISSION: "Film submissions",
  BUYER_ACCESS: "Buyer access",
  FILM_LICENSING: "Film licensing",
  MEDIA_SERVICES: "Media services",
  MEDIA_STORAGE: "Media storage",
  DISTRIBUTION_PARTNERSHIP: "Partners & distribution",
  OTHER: "Other business",
};

export function enquiryTypeLabel(type: string): string {
  return TYPE_LABELS[type] ?? type.replaceAll("_", " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
}

const STAGE_ORDER: EnquiryStage[] = ["NEW", "IN_REVIEW", "QUALIFIED", "CLOSED"];

export function summarizeEnquiries(enquiries: SalesEnquiry[], hotLimit = 5): EnquiryPipeline {
  const byStage: Record<EnquiryStage, number> = { NEW: 0, IN_REVIEW: 0, QUALIFIED: 0, CLOSED: 0 };
  const openByTypeMap = new Map<string, number>();
  const open: SalesEnquiry[] = [];
  for (const enquiry of enquiries) {
    const stage = (STAGE_ORDER as string[]).includes(enquiry.status)
      ? (enquiry.status as EnquiryStage)
      : "NEW";
    byStage[stage] += 1;
    if (stage !== "CLOSED") {
      open.push(enquiry);
      openByTypeMap.set(enquiry.enquiry_type, (openByTypeMap.get(enquiry.enquiry_type) ?? 0) + 1);
    }
  }
  // Qualified first (closest to money), then new, then in-review;
  // inside a stage the longest-waiting lead is contacted first.
  const stageRank: Record<string, number> = { QUALIFIED: 0, NEW: 1, IN_REVIEW: 2, CLOSED: 3 };
  const hotLeads = [...open]
    .sort((a, b) => {
      const rank = (stageRank[a.status] ?? 1) - (stageRank[b.status] ?? 1);
      if (rank !== 0) return rank;
      return String(a.created_at).localeCompare(String(b.created_at));
    })
    .slice(0, hotLimit);
  return {
    total: enquiries.length,
    open: open.length,
    byStage,
    openByType: [...openByTypeMap.entries()]
      .map(([type, count]) => ({ type, label: enquiryTypeLabel(type), count }))
      .sort((a, b) => b.count - a.count),
    hotLeads,
  };
}

export interface StoryPaymentRow {
  amountPaise: number;
  paymentStatus: string;
  creditStatus: string | null;
  consumedConceptId: string | null;
}

export interface StorySales {
  /** Captured ₹999 story payments only — created/failed never count. */
  capturedCount: number;
  capturedPaise: number;
  /** Paid credits not yet used for a submission: follow up, they paid. */
  paidAwaitingSubmission: number;
}

export function summarizeStoryPayments(payments: StoryPaymentRow[]): StorySales {
  let capturedCount = 0;
  let capturedPaise = 0;
  let paidAwaitingSubmission = 0;
  for (const payment of payments) {
    if (payment.paymentStatus !== "captured") continue;
    capturedCount += 1;
    capturedPaise += payment.amountPaise;
    if (payment.creditStatus === "available" && !payment.consumedConceptId) {
      paidAwaitingSubmission += 1;
    }
  }
  return { capturedCount, capturedPaise, paidAwaitingSubmission };
}

/** Whole days a lead has been waiting; 0 = today. */
export function waitingDays(createdAt: string, now: Date = new Date()): number {
  const created = new Date(createdAt).getTime();
  if (!Number.isFinite(created)) return 0;
  return Math.max(0, Math.floor((now.getTime() - created) / 86_400_000));
}

export function waitingLabel(createdAt: string, now: Date = new Date()): string {
  const days = waitingDays(createdAt, now);
  if (days === 0) return "today";
  if (days === 1) return "waiting 1 day";
  return `waiting ${days} days`;
}

export function formatInr(paise: number): string {
  const rupees = paise / 100;
  return "₹" + rupees.toLocaleString("en-IN", { maximumFractionDigits: rupees % 1 === 0 ? 0 : 2 });
}

export interface SalesChannel {
  id: string;
  title: string;
  /** Live count/value line, derived from real records only. */
  line: string;
  /** The one next sales action for this channel. */
  action: string;
  href: string;
  button: string;
  /** True when this channel needs the founder today. */
  hot: boolean;
}

export function buildSalesChannels(input: {
  loop: { rentals: number; activeSubscribers: number; users: number; waitingAtPlan: number; planNoRent: number } | null;
  pipeline: EnquiryPipeline;
  story: StorySales;
  storyPendingReview: number;
  blockedFilms: number;
  liveFilms: number;
  /** Buyer/investor channel access requests waiting for approval. */
  channelAccessPending?: number;
  /** Open per-title buyer/investor enquiries on private channels. */
  channelEnquiriesOpen?: number;
}): SalesChannel[] {
  const { loop, pipeline, story, storyPendingReview, blockedFilms, liveFilms } = input;
  const channelAccessPending = input.channelAccessPending ?? 0;
  const channelEnquiriesOpen = input.channelEnquiriesOpen ?? 0;
  const buyerLeads = pipeline.openByType
    .filter((t) => t.type === "BUYER_ACCESS" || t.type === "FILM_LICENSING")
    .reduce((n, t) => n + t.count, 0);
  const serviceLeads = pipeline.openByType
    .filter((t) => t.type === "MEDIA_SERVICES" || t.type === "MEDIA_STORAGE")
    .reduce((n, t) => n + t.count, 0);
  const partnerLeads = pipeline.openByType
    .filter((t) => t.type === "DISTRIBUTION_PARTNERSHIP")
    .reduce((n, t) => n + t.count, 0);
  const filmLeads = pipeline.openByType
    .filter((t) => t.type === "FILM_SUBMISSION")
    .reduce((n, t) => n + t.count, 0);

  return [
    {
      id: "loop",
      title: "Loop rentals",
      line: loop
        ? `${loop.rentals} rentals · ${loop.activeSubscribers} active plans · ${loop.users} users`
        : "Loop figures unavailable right now",
      action: loop && loop.waitingAtPlan > 0
        ? `${loop.waitingAtPlan} user${loop.waitingAtPlan === 1 ? "" : "s"} waiting at the plan step — send the voucher link`
        : loop && loop.planNoRent > 0
          ? `${loop.planNoRent} with a plan, no rental yet — nudge to rent`
          : "Share the voucher link — every activation is a ₹99 rental chance",
      href: "/admin/loop-business",
      button: "Loop Business",
      hot: Boolean(loop && (loop.waitingAtPlan > 0 || loop.planNoRent > 0)),
    },
    {
      id: "buyers",
      title: "Buyers & licensing",
      line: channelAccessPending > 0
        ? `${channelAccessPending} buyer/investor access waiting approval${channelEnquiriesOpen > 0 ? ` · ${channelEnquiriesOpen} title enquiries open` : ""}`
        : buyerLeads > 0 ? `${buyerLeads} open buyer / licensing enquiries` : "No open buyer enquiries yet",
      action: channelAccessPending > 0
        ? "Approve or reject access — buyers cannot buy until approved"
        : buyerLeads > 0 ? "Reply to the oldest buyer lead first" : "Buyer access is free and reviewed — share the Bridge buyers page",
      href: channelAccessPending > 0 ? "/admin/channels" : "/admin/enquiries",
      button: channelAccessPending > 0 ? "Decide access" : "Open enquiries",
      hot: buyerLeads > 0 || channelAccessPending > 0,
    },
    {
      id: "story",
      title: "Story submissions ₹999",
      line: `${story.capturedCount} paid · ${formatInr(story.capturedPaise)} captured`,
      action: story.paidAwaitingSubmission > 0
        ? `${story.paidAwaitingSubmission} paid, not submitted yet — follow up`
        : storyPendingReview > 0
          ? `${storyPendingReview} submissions waiting for review`
          : "Share the story submission page with writers",
      href: "/admin/workstations?tab=Concepts",
      button: "Story desk",
      hot: story.paidAwaitingSubmission > 0 || storyPendingReview > 0,
    },
    {
      id: "services",
      title: "Media services",
      line: serviceLeads > 0 ? `${serviceLeads} open service enquiries` : "No open service enquiries yet",
      action: serviceLeads > 0 ? "Quote the oldest service enquiry" : "Services are quote-first — share the services page",
      href: "/admin/enquiries",
      button: "Open enquiries",
      hot: serviceLeads > 0,
    },
    {
      id: "films",
      title: "Films to unlock",
      line: `${liveFilms} live on Loop · ${blockedFilms} blocked by gates`,
      action: blockedFilms > 0
        ? "Each blocked film is a catalogue + rental waiting — clear its gate"
        : filmLeads > 0
          ? `${filmLeads} film submission enquiries open`
          : "Invite the next film owner",
      href: "/admin/publishing",
      button: "Publishing",
      hot: blockedFilms > 0,
    },
    {
      id: "partners",
      title: "Partners & sponsors",
      line: partnerLeads > 0 ? `${partnerLeads} open partner enquiries` : "No partner enquiries yet",
      action: partnerLeads > 0 ? "Reply and confirm terms in writing" : "Referral, sponsor and territory channels are live on Bridge",
      href: "/admin/enquiries",
      button: "Open enquiries",
      hot: partnerLeads > 0,
    },
  ];
}
