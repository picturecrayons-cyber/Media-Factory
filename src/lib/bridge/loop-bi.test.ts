import assert from "node:assert/strict";
import test from "node:test";
import {
  completionPct,
  csvCell,
  expiredUsers,
  paidVoucherSplit,
  paymentsCsv,
  reconciliation,
  registrationsByDay,
  renewalDue,
  rentalStates,
  revenueSeries,
  shouldShowChart,
  type BiPayment,
  type BiUser,
} from "./loop-bi.ts";

const payment = (over: Partial<BiPayment>): BiPayment => ({
  id: "pay_1", type: "rental", label: "Jananam", amountPaise: 9900, promo: false,
  status: "captured", at: "2026-12-27T10:00:00+05:30", ...over,
});
const user = (over: Partial<BiUser>): BiUser => ({
  id: "u1", name: "Viewer", email: null, phone: null, joinedAt: "2026-12-20T10:00:00+05:30",
  planKey: null, planActive: false, planExpiresAt: null, rentals: 0, paidPaise: 0,
  streamingSeconds: null, ...over,
});

test("paid/voucher split is unavailable, never fake zero, when Loop omits it", () => {
  assert.deepEqual(paidVoucherSplit({}), { paid: null, voucher: null });
  assert.deepEqual(paidVoucherSplit({ activePaidSubscribers: 0, activeVoucherSubscribers: 4 }), { paid: 0, voucher: 4 });
});

test("expired rentals only when Loop sends them (no rentals-active derivation)", () => {
  assert.equal(rentalStates({ rentals: 2, activeRentals: 2 }).expired, null);
  assert.equal(rentalStates({ rentals: 2, activeRentals: 1, expiredRentals: 1, activePromoRentals: 1 }).expired, 1);
});

test("revenue series counts captured only, buckets by IST day/week/month", () => {
  const payments = [
    payment({}),
    payment({ id: "pay_2", type: "subscription", amountPaise: 49900, at: "2026-12-27T23:30:00+05:30" }),
    payment({ id: "promo", promo: true, status: "voucher", amountPaise: 0 }),
    payment({ id: "failed", status: "failed" }),
    payment({ id: "refunded", status: "refunded", type: "subscription", amountPaise: 49900 }),
    payment({ id: "unknown", amountPaise: null }),
  ];
  const daily = revenueSeries(payments, "day");
  assert.equal(daily.length, 1);
  assert.deepEqual(
    { total: daily[0].totalPaise, sub: daily[0].subscriptionPaise, rent: daily[0].rentalPaise, count: daily[0].count },
    { total: 59800, sub: 49900, rent: 9900, count: 2 },
  );
  assert.equal(revenueSeries(payments, "month")[0].key, "2026-12");
  assert.equal(shouldShowChart(daily), false);
});

test("registrations, renewal due, expired, completion", () => {
  const now = new Date("2026-12-27T00:00:00+05:30").getTime();
  const users = [
    user({ id: "a", planActive: true, planKey: "sub_3m", planExpiresAt: "2027-01-05T00:00:00+05:30" }),
    user({ id: "b", planKey: "sub_3m", planExpiresAt: "2026-12-01T00:00:00+05:30", expiredSubscriptions: 1 }),
    user({ id: "c", joinedAt: "2026-12-21T10:00:00+05:30" }),
  ];
  assert.deepEqual(registrationsByDay(users).map((r) => r.count), [2, 1]);
  assert.deepEqual(renewalDue(users, now).map((u) => u.id), ["a"]);
  assert.deepEqual(expiredUsers(users, now).map((u) => u.id), ["b"]);
  assert.equal(completionPct({ id: "f", title: "J", published: true, rentals: 2, rentalRevenuePaise: 19800, activeRentals: 1, uniqueViewers: 2, startedViewers: 2, completions: 1, watchlistSaves: 0, streamingSeconds: 60 }), 50);
  assert.equal(completionPct({ id: "f", title: "J", published: true, rentals: 0, rentalRevenuePaise: 0, activeRentals: 0, uniqueViewers: 0, completions: 0, watchlistSaves: null, streamingSeconds: null }), null);
});

test("reconciliation fees are null without coverage, summed with coverage", () => {
  const bare = reconciliation([payment({})]);
  assert.equal(bare.feePaise, null);
  assert.equal(bare.feeCoverage, "0/1");
  const withFee = reconciliation([payment({ feePaise: 234, taxPaise: 36 }), payment({ id: "p2", status: "failed" })]);
  assert.equal(withFee.feePaise, 234);
  assert.equal(withFee.failedCount, 1);
  assert.equal(withFee.capturedPaise, 9900);
});

test("CSV escaping and formula-injection guard", () => {
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
  assert.equal(csvCell("=2+2"), "'=2+2");
  assert.equal(csvCell("@handle"), "'@handle");
  assert.equal(csvCell(null), "");
  const csv = paymentsCsv([payment({ userName: "=evil", label: "Film, Part 1" })]);
  assert.ok(csv.includes("'=evil"));
  assert.ok(csv.includes('"Film, Part 1"'));
});
