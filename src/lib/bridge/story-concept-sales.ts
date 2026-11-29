export type StoryConceptReviewStatus =
  | "NOT_STARTED"
  | "IN_REVIEW"
  | "NEEDS_INFO"
  | "OUTCOME_RECORDED"
  | "CLOSED";

export type StoryConceptOutcome =
  | "SELECTED"
  | "REVISION_REQUESTED"
  | "NOT_SELECTED"
  | "INCOMPLETE_OR_WITHDRAWN";

const transitions: Record<StoryConceptReviewStatus, StoryConceptReviewStatus[]> = {
  NOT_STARTED: ["IN_REVIEW"],
  IN_REVIEW: ["NEEDS_INFO", "OUTCOME_RECORDED"],
  NEEDS_INFO: ["IN_REVIEW"],
  OUTCOME_RECORDED: ["CLOSED"],
  CLOSED: [],
};

export function assertStoryConceptReviewTransition(
  from: StoryConceptReviewStatus,
  to: StoryConceptReviewStatus,
  guards: { paymentVerified: boolean; intakeComplete: boolean },
): void {
  if (!transitions[from].includes(to)) {
    throw new Error(`Invalid Story/Concept review transition: ${from} -> ${to}`);
  }
  if (to === "IN_REVIEW" && (!guards.paymentVerified || !guards.intakeComplete)) {
    throw new Error("Verified payment and completed intake are required before review starts.");
  }
}

function istParts(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return { year: value("year"), month: value("month"), day: value("day") };
}

/** Ten Monday-Friday working days, deadline at 18:00 IST on day ten.
 * Public holidays are not excluded until a formally maintained holiday calendar exists.
 */
export function storyConceptWorkingDayDeadline(
  start: Date,
  workingDays = 10,
): Date {
  if (!Number.isInteger(workingDays) || workingDays < 1 || workingDays > 60) {
    throw new Error("Working-day SLA must be between 1 and 60 days.");
  }
  const local = istParts(start);
  const cursor = new Date(Date.UTC(local.year, local.month - 1, local.day));
  let counted = 0;
  while (counted < workingDays) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) counted += 1;
  }
  // 18:00 IST = 12:30 UTC.
  return new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), cursor.getUTCDate(), 12, 30));
}

export function storyConceptPauseSeconds(pausedAt: Date, resumedAt: Date): number {
  const seconds = Math.floor((resumedAt.getTime() - pausedAt.getTime()) / 1000);
  if (seconds < 0) throw new Error("Resume time cannot precede pause time.");
  return seconds;
}

export type StoryConceptSalesEvent = {
  paymentStatus: "PENDING" | "PAID" | "REFUNDED";
  capturedAmountPaise: number;
  refundedAmountPaise: number;
  reviewStatus: StoryConceptReviewStatus;
  createdAt: Date;
  outcomeRecordedAt: Date | null;
};

export function summarizeStoryConceptSales(events: StoryConceptSalesEvent[]) {
  const paid = events.filter((event) => event.capturedAmountPaise > 0);
  const capturedPaise = paid.reduce((sum, event) => sum + event.capturedAmountPaise, 0);
  const refundedPaise = paid.reduce((sum, event) => sum + event.refundedAmountPaise, 0);
  const completed = paid.filter((event) => event.outcomeRecordedAt);
  const turnaroundMs = completed.reduce(
    (sum, event) => sum + (event.outcomeRecordedAt!.getTime() - event.createdAt.getTime()),
    0,
  );
  return {
    enquiries: events.length,
    verifiedPaidSubmissions: paid.filter((event) => event.paymentStatus === "PAID" || event.paymentStatus === "REFUNDED").length,
    capturedPaise,
    refundedPaise,
    netCollectedPaise: capturedPaise - refundedPaise,
    reviewsInProgress: paid.filter((event) => event.reviewStatus === "IN_REVIEW" || event.reviewStatus === "NEEDS_INFO").length,
    outcomesRecorded: completed.length,
    averageTurnaroundHours: completed.length ? turnaroundMs / completed.length / 3_600_000 : null,
  };
}
