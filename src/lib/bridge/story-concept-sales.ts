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
  holidayDates: string[] = [],
): Date {
  const holidays = new Set(holidayDates);
  if (!Number.isInteger(workingDays) || workingDays < 1 || workingDays > 60) {
    throw new Error("Working-day SLA must be between 1 and 60 days.");
  }
  const local = istParts(start);
  const cursor = new Date(Date.UTC(local.year, local.month - 1, local.day));
  let counted = 0;
  while (counted < workingDays) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const day = cursor.getUTCDay();
    const key = cursor.toISOString().slice(0, 10);
    if (day !== 0 && day !== 6 && !holidays.has(key)) counted += 1;
  }
  // 18:00 IST = 12:30 UTC.
  return new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), cursor.getUTCDate(), 12, 30));
}

function istClock(date: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return { hour: value("hour"), minute: value("minute"), second: value("second") };
}

function istOfficeWindow(date: Date, holidays: Set<string> = new Set()) {
  const local = istParts(date);
  const weekday = new Date(Date.UTC(local.year, local.month - 1, local.day)).getUTCDay();
  const key = `${local.year}-${String(local.month).padStart(2, "0")}-${String(local.day).padStart(2, "0")}`;
  if (weekday === 0 || weekday === 6 || holidays.has(key)) return null;
  return {
    start: new Date(Date.UTC(local.year, local.month - 1, local.day, 4, 30)),
    end: new Date(Date.UTC(local.year, local.month - 1, local.day, 12, 30)),
  };
}

export function storyConceptBusinessSecondsBetween(start: Date, end: Date, holidayDates: string[] = []): number {
  const holidays = new Set(holidayDates);
  if (end.getTime() < start.getTime()) throw new Error("Resume time cannot precede pause time.");
  const first = istParts(start);
  const last = istParts(end);
  const cursor = new Date(Date.UTC(first.year, first.month - 1, first.day));
  const lastDay = Date.UTC(last.year, last.month - 1, last.day);
  let totalMs = 0;
  while (cursor.getTime() <= lastDay) {
    const window = istOfficeWindow(cursor, holidays);
    if (window) {
      const from = Math.max(start.getTime(), window.start.getTime());
      const to = Math.min(end.getTime(), window.end.getTime());
      if (to > from) totalMs += to - from;
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return Math.floor(totalMs / 1000);
}

export function addStoryConceptBusinessSeconds(start: Date, seconds: number, holidayDates: string[] = []): Date {
  const holidays = new Set(holidayDates);
  if (!Number.isFinite(seconds) || seconds < 0) throw new Error("Business seconds must be non-negative.");
  let remainingMs = Math.floor(seconds) * 1000;
  let cursor = new Date(start);
  while (remainingMs > 0) {
    const window = istOfficeWindow(cursor, holidays);
    if (!window || cursor.getTime() >= window.end.getTime()) {
      const local = istParts(cursor);
      cursor = new Date(Date.UTC(local.year, local.month - 1, local.day + 1, 4, 30));
      continue;
    }
    if (cursor.getTime() < window.start.getTime()) cursor = window.start;
    const available = window.end.getTime() - cursor.getTime();
    const consumed = Math.min(remainingMs, available);
    cursor = new Date(cursor.getTime() + consumed);
    remainingMs -= consumed;
  }
  return cursor;
}

export function storyConceptPauseSeconds(pausedAt: Date, resumedAt: Date, holidayDates: string[] = []): number {
  return storyConceptBusinessSecondsBetween(pausedAt, resumedAt, holidayDates);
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
