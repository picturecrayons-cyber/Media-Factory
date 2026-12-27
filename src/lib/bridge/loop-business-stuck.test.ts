import assert from "node:assert/strict";
import test from "node:test";
import { loopStuckCounts, loopStuckStatus } from "./loop-business-stuck.ts";
import type { LoopBusinessUser } from "./loop-business.ts";

const base: LoopBusinessUser = {
  id: "u1",
  name: "Test User",
  email: "test@example.com",
  phone: null,
  joinedAt: "2026-12-27T10:00:00.000Z",
  lastSignInAt: "2026-12-27T10:05:00.000Z",
  profileComplete: true,
  planKey: null,
  planActive: false,
  planExpiresAt: null,
  rentals: 0,
  voucherRedeemed: false,
  voucherRedemptions: 0,
  paidPaise: 0,
  streamingSeconds: 0,
  completedFilms: 0,
  lastStreamedAt: null,
};

test("no plan + voucher not redeemed reads as waiting at plan step, reason unknown", () => {
  const status = loopStuckStatus(base);
  assert.equal(status.stage, "no-plan");
  assert.match(status.label, /no plan yet \(voucher not redeemed\)/);
  assert.match(status.detail, /unknown/);
});

test("rented with 0s streaming reads as rented, not started, reason unknown", () => {
  const status = loopStuckStatus({ ...base, planKey: "sub_3m", planActive: true, rentals: 1, voucherRedeemed: true });
  assert.equal(status.stage, "rented-not-watched");
  assert.match(status.label, /not started watching yet/);
  assert.match(status.detail, /not tracked yet/);
});

test("plan active without rental, watching, and completed stages", () => {
  assert.equal(loopStuckStatus({ ...base, planKey: "sub_3m", planActive: true }).stage, "plan-no-rent");
  assert.equal(loopStuckStatus({ ...base, rentals: 1, streamingSeconds: 600 }).stage, "watching");
  assert.match(loopStuckStatus({ ...base, rentals: 1, streamingSeconds: 600 }).label, /10 min/);
  assert.equal(
    loopStuckStatus({ ...base, rentals: 1, streamingSeconds: 7200, completedFilms: 1 }).stage,
    "completed",
  );
  assert.equal(loopStuckStatus({ ...base, planKey: "sub_3m", planActive: false }).stage, "plan-expired");
});

test("unknown voucher state and untracked streaming are labelled unknown, never invented", () => {
  assert.match(loopStuckStatus({ ...base, voucherRedeemed: null }).label, /voucher state unknown/);
  const untracked = loopStuckStatus({ ...base, rentals: 1, streamingSeconds: null });
  assert.equal(untracked.stage, "rented-unknown");
  assert.match(untracked.label, /watching unknown/);
});

test("failed payments render only when the payload carries them", () => {
  assert.doesNotMatch(loopStuckStatus(base).detail, /failed payment/);
  assert.match(
    loopStuckStatus({ ...base, failedPayments: 2, lastFailedPaymentAt: "2026-12-27T11:00:00.000Z" }).detail,
    /2 failed payments recorded/,
  );
});

test("stage counts sum to the user total", () => {
  const users = [
    base,
    { ...base, id: "u2", planKey: "sub_3m", planActive: true },
    { ...base, id: "u3", planKey: "sub_3m", planActive: true, rentals: 1 },
    { ...base, id: "u4", rentals: 1, streamingSeconds: 300 },
    { ...base, id: "u5", rentals: 1, streamingSeconds: 7200, completedFilms: 1 },
  ];
  const counts = loopStuckCounts(users);
  assert.equal(counts.total, 5);
  assert.equal(
    counts.waitingAtPlan + counts.planNoRent + counts.rentedNotWatched + counts.rentedUnknown + counts.watching + counts.completed,
    counts.total,
  );
  assert.equal(counts.rentedNotWatched, 1);
});
