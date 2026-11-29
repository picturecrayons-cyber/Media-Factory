import assert from "node:assert/strict";
import test from "node:test";
import {
  addStoryConceptBusinessSeconds,
  assertStoryConceptReviewTransition,
  storyConceptBusinessSecondsBetween,
  storyConceptPauseSeconds,
  storyConceptWorkingDayDeadline,
  summarizeStoryConceptSales,
} from "./story-concept-sales.ts";

test("review cannot start until payment and intake are both verified", () => {
  assert.throws(
    () => assertStoryConceptReviewTransition("NOT_STARTED", "IN_REVIEW", {
      paymentVerified: false,
      intakeComplete: true,
    }),
    /Verified payment and completed intake/,
  );
  assert.throws(
    () => assertStoryConceptReviewTransition("NOT_STARTED", "IN_REVIEW", {
      paymentVerified: true,
      intakeComplete: false,
    }),
    /Verified payment and completed intake/,
  );
  assert.doesNotThrow(() =>
    assertStoryConceptReviewTransition("NOT_STARTED", "IN_REVIEW", {
      paymentVerified: true,
      intakeComplete: true,
    }),
  );
});

test("review transitions do not allow skipping review or reopening a closed case", () => {
  assert.throws(() =>
    assertStoryConceptReviewTransition("NOT_STARTED", "OUTCOME_RECORDED" as never, {
      paymentVerified: true,
      intakeComplete: true,
    }),
  );
  assert.throws(() =>
    assertStoryConceptReviewTransition("CLOSED", "IN_REVIEW", {
      paymentVerified: true,
      intakeComplete: true,
    }),
  );
  assert.doesNotThrow(() =>
    assertStoryConceptReviewTransition("IN_REVIEW", "NEEDS_INFO", {
      paymentVerified: true,
      intakeComplete: true,
    }),
  );
});

test("ten working days are calculated in IST and skip weekends", () => {
  // Friday 2026-11-27 10:00 IST -> Friday 2026-12-11 18:00 IST.
  const deadline = storyConceptWorkingDayDeadline(new Date("2026-11-27T04:30:00.000Z"));
  assert.equal(deadline.toISOString(), "2026-12-11T12:30:00.000Z");
});

test("customer pauses count IST office hours only and extend the due date by business time", () => {
  // Friday 16:00 IST to Monday 12:00 IST = 2 hours Friday + 2 hours Monday.
  const pausedAt = new Date("2026-11-27T10:30:00.000Z");
  const resumedAt = new Date("2026-11-30T06:30:00.000Z");
  const pausedSeconds = storyConceptBusinessSecondsBetween(pausedAt, resumedAt);
  assert.equal(pausedSeconds, 4 * 60 * 60);
  const dueAt = new Date("2026-12-11T12:30:00.000Z");
  assert.equal(
    addStoryConceptBusinessSeconds(dueAt, pausedSeconds).toISOString(),
    "2026-12-14T08:30:00.000Z",
  );
});

test("configured India public holidays are excluded from the ten-working-day SLA", () => {
  const deadline = storyConceptWorkingDayDeadline(
    new Date("2026-11-27T04:30:00.000Z"),
    10,
    ["2026-11-30"],
  );
  assert.equal(deadline.toISOString(), "2026-12-14T12:30:00.000Z");
});

test("invalid SLA windows and negative pauses are rejected", () => {
  assert.throws(() => storyConceptWorkingDayDeadline(new Date(), 0));
  assert.throws(() =>
    storyConceptPauseSeconds(new Date("2026-11-30T10:00:00Z"), new Date("2026-11-30T09:59:59Z")),
  );
  assert.equal(
    storyConceptPauseSeconds(new Date("2026-11-30T10:00:00Z"), new Date("2026-11-30T10:30:00Z")),
    1800,
  );
});

test("sales summary counts only captured cash and nets refunds", () => {
  const summary = summarizeStoryConceptSales([
    {
      paymentStatus: "PAID",
      capturedAmountPaise: 149900,
      refundedAmountPaise: 0,
      reviewStatus: "IN_REVIEW",
      createdAt: new Date("2026-11-01T00:00:00Z"),
      outcomeRecordedAt: null,
    },
    {
      paymentStatus: "REFUNDED",
      capturedAmountPaise: 149900,
      refundedAmountPaise: 149900,
      reviewStatus: "CLOSED",
      createdAt: new Date("2026-11-02T00:00:00Z"),
      outcomeRecordedAt: new Date("2026-11-05T00:00:00Z"),
    },
    {
      paymentStatus: "PENDING",
      capturedAmountPaise: 0,
      refundedAmountPaise: 0,
      reviewStatus: "NOT_STARTED",
      createdAt: new Date("2026-11-03T00:00:00Z"),
      outcomeRecordedAt: null,
    },
  ]);
  assert.equal(summary.enquiries, 3);
  assert.equal(summary.verifiedPaidSubmissions, 2);
  assert.equal(summary.capturedPaise, 299800);
  assert.equal(summary.refundedPaise, 149900);
  assert.equal(summary.netCollectedPaise, 149900);
  assert.equal(summary.reviewsInProgress, 1);
  assert.equal(summary.outcomesRecorded, 1);
});
