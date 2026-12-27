// Loop Business Intelligence helpers (founder 2026-12-27). Pure derivations
// over the signed Loop business payload: no fetch, no React. Honesty rule
// throughout: an absent field is null/unavailable, never a fabricated 0.
// A real counted zero (0 paid plans sold, Rs0 plan revenue) stays 0.

export type LoopBiTab = "overview" | "users" | "films" | "subscriptions" | "revenue" | "reports";
export const LOOP_BI_TABS: Array<{ id: LoopBiTab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "users", label: "Users" },
  { id: "films", label: "Films" },
  { id: "subscriptions", label: "Plans & rentals" },
  { id: "revenue", label: "Revenue" },
  { id: "reports", label: "Reports" },
];
export const isLoopBiTab = (value: unknown): value is LoopBiTab =>
  LOOP_BI_TABS.some((tab) => tab.id === value);

export interface BiPayment {
  id: string;
  type: string;
  label: string;
  amountPaise: number | null;
  promo: boolean;
  status?: string;
  at: string | null;
  userName?: string;
  userEmail?: string | null;
  userId?: string;
  titleId?: string | null;
  feePaise?: number | null;
  taxPaise?: number | null;
  refundedPaise?: number | null;
}
export interface BiUser {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  joinedAt: string | null;
  planKey: string | null;
  planActive: boolean;
  planSource?: "paid" | "voucher" | null;
  planExpiresAt: string | null;
  rentals: number;
  paidPaise: number;
  streamingSeconds: number | null;
  expiredSubscriptions?: number;
}
export interface BiFilm {
  id: string;
  title: string;
  published: boolean;
  rentals: number;
  rentalRevenuePaise: number;
  activeRentals: number;
  uniqueViewers: number;
  startedViewers?: number;
  completions: number;
  watchlistSaves: number | null;
  streamingSeconds: number | null;
}

/** Paid vs voucher active subscribers. Nulls when Loop has not sent the
 *  split yet — never derive paid = active - promoGranted (grants expire). */
export function paidVoucherSplit(totals: {
  activePaidSubscribers?: number;
  activeVoucherSubscribers?: number;
}): { paid: number | null; voucher: number | null } {
  return {
    paid: typeof totals.activePaidSubscribers === "number" ? totals.activePaidSubscribers : null,
    voucher: typeof totals.activeVoucherSubscribers === "number" ? totals.activeVoucherSubscribers : null,
  };
}

/** Rental purchase / active / expired are different bases and must not be
 *  double-counted: purchases are captured payment events, active/expired
 *  are current entitlement rows (a re-rental overwrites the row). Expired
 *  is only shown when Loop sends it; rentals - activeRentals is wrong
 *  whenever promo rentals exist. */
export function rentalStates(totals: {
  rentals: number;
  activeRentals: number;
  activePaidRentals?: number;
  activePromoRentals?: number;
  promoRentals?: number;
  expiredRentals?: number;
  refundedRentals?: number;
}) {
  const orNull = (v: number | undefined) => (typeof v === "number" ? v : null);
  return {
    purchased: totals.rentals,
    active: totals.activeRentals,
    activePaid: orNull(totals.activePaidRentals),
    activePromo: orNull(totals.activePromoRentals),
    promo: orNull(totals.promoRentals),
    expired: orNull(totals.expiredRentals),
    refunded: orNull(totals.refundedRentals),
  };
}

const istDay = (iso: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

export type SeriesPeriod = "day" | "week" | "month";
export interface RevenueBucket {
  key: string;
  label: string;
  totalPaise: number;
  subscriptionPaise: number;
  rentalPaise: number;
  count: number;
}
const isRevenuePayment = (p: BiPayment) =>
  !p.promo && p.amountPaise !== null && (p.status === undefined || p.status === "captured");

/** Daily/weekly/monthly gross series (Asia/Kolkata buckets) from captured
 *  payments only. Voucher, failed and refunded rows never count as revenue. */
export function revenueSeries(payments: BiPayment[], period: SeriesPeriod): RevenueBucket[] {
  const buckets = new Map<string, RevenueBucket>();
  for (const payment of payments) {
    if (!isRevenuePayment(payment) || !payment.at) continue;
    const day = istDay(payment.at);
    let key = day;
    if (period === "month") key = day.slice(0, 7);
    if (period === "week") {
      const date = new Date(`${day}T00:00:00Z`);
      const dow = (date.getUTCDay() + 6) % 7; // Monday = 0
      date.setUTCDate(date.getUTCDate() - dow);
      key = date.toISOString().slice(0, 10);
    }
    const bucket = buckets.get(key) ?? { key, label: key, totalPaise: 0, subscriptionPaise: 0, rentalPaise: 0, count: 0 };
    bucket.totalPaise += payment.amountPaise ?? 0;
    if (payment.type === "subscription") bucket.subscriptionPaise += payment.amountPaise ?? 0;
    if (payment.type === "rental") bucket.rentalPaise += payment.amountPaise ?? 0;
    bucket.count += 1;
    buckets.set(key, bucket);
  }
  return [...buckets.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/** Chart card only when it can say something: 3+ non-zero buckets. */
export const shouldShowChart = (buckets: RevenueBucket[]) =>
  buckets.filter((b) => b.totalPaise > 0).length >= 3;

export function registrationsByDay(users: BiUser[]): Array<{ key: string; count: number }> {
  const buckets = new Map<string, number>();
  for (const user of users) {
    if (!user.joinedAt) continue;
    const day = istDay(user.joinedAt);
    buckets.set(day, (buckets.get(day) ?? 0) + 1);
  }
  return [...buckets.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => a.key.localeCompare(b.key));
}

const DAY_MS = 86_400_000;
export function renewalDue(users: BiUser[], nowMs: number, withinDays = 14): BiUser[] {
  return users
    .filter((u) => u.planActive && u.planExpiresAt && new Date(u.planExpiresAt).getTime() - nowMs <= withinDays * DAY_MS && new Date(u.planExpiresAt).getTime() > nowMs)
    .sort((a, b) => String(a.planExpiresAt).localeCompare(String(b.planExpiresAt)));
}
export function expiredUsers(users: BiUser[], nowMs: number): BiUser[] {
  return users.filter(
    (u) => !u.planActive && ((u.expiredSubscriptions ?? 0) > 0 || (u.planKey && u.planExpiresAt && new Date(u.planExpiresAt).getTime() <= nowMs)),
  );
}
export const pct = (part: number, whole: number): number | null =>
  whole > 0 ? Math.round((part / whole) * 100) : null;
export const completionPct = (film: BiFilm): number | null =>
  typeof film.startedViewers === "number" ? pct(film.completions, film.startedViewers) : null;

/** Reconciliation summary over the payments list shown. Fees/tax are only
 *  summed when present on a row; coverage says how many captured rows
 *  carried them, so a partial sum never reads as the full fee bill. */
export function reconciliation(payments: BiPayment[]) {
  const captured = payments.filter(isRevenuePayment);
  const withFee = captured.filter((p) => typeof p.feePaise === "number");
  const withTax = captured.filter((p) => typeof p.taxPaise === "number");
  return {
    capturedCount: captured.length,
    capturedPaise: captured.reduce((sum, p) => sum + (p.amountPaise ?? 0), 0),
    voucherCount: payments.filter((p) => p.promo || p.status === "voucher").length,
    failedCount: payments.filter((p) => p.status === "failed").length,
    refundedCount: payments.filter((p) => p.status === "refunded").length,
    unknownAmountCount: payments.filter((p) => p.amountPaise === null && p.status !== "failed").length,
    feePaise: withFee.length ? withFee.reduce((sum, p) => sum + (p.feePaise ?? 0), 0) : null,
    feeCoverage: `${withFee.length}/${captured.length}`,
    taxPaise: withTax.length ? withTax.reduce((sum, p) => sum + (p.taxPaise ?? 0), 0) : null,
    taxCoverage: `${withTax.length}/${captured.length}`,
  };
}

// CSV: client-side only, zero cost. Escape quotes/commas/newlines and
// neutralise spreadsheet formula injection (leading = + - @ tab CR).
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
export const toCsv = (headers: string[], rows: unknown[][]) =>
  [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";

export const usersCsv = (users: BiUser[]) =>
  toCsv(
    ["name", "email", "phone", "joined_at", "plan_key", "plan_active", "plan_source", "plan_expires_at", "rentals", "paid_paise", "streaming_position_seconds"],
    users.map((u) => [u.name, u.email, u.phone, u.joinedAt, u.planKey, u.planActive, u.planSource ?? "", u.planExpiresAt, u.rentals, u.paidPaise, u.streamingSeconds]),
  );
export const paymentsCsv = (payments: BiPayment[]) =>
  toCsv(
    ["payment_id", "type", "status", "label", "amount_paise", "promo", "fee_paise", "tax_paise", "refunded_paise", "user_name", "user_email", "at"],
    payments.map((p) => [p.id, p.type, p.status ?? (p.promo ? "voucher" : "captured"), p.label, p.amountPaise, p.promo, p.feePaise ?? "", p.taxPaise ?? "", p.refundedPaise ?? "", p.userName ?? "", p.userEmail ?? "", p.at]),
  );
export const filmsCsv = (films: BiFilm[]) =>
  toCsv(
    ["title", "published", "rentals", "rental_revenue_paise", "active_rentals", "unique_viewers", "started_viewers", "completions", "completion_pct", "watchlist_saves", "streaming_position_seconds"],
    films.map((f) => [f.title, f.published, f.rentals, f.rentalRevenuePaise, f.activeRentals, f.uniqueViewers, f.startedViewers ?? "", f.completions, completionPct(f) ?? "", f.watchlistSaves ?? "", f.streamingSeconds]),
  );
