import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSalesChannels,
  formatInr,
  summarizeEnquiries,
  summarizeStoryPayments,
  waitingLabel,
  type SalesEnquiry,
} from "./sales-command.ts";

const enquiry = (partial: Partial<SalesEnquiry>): SalesEnquiry => ({
  id: "e1",
  category: "BUYER",
  enquiry_type: "BUYER_ACCESS",
  contact_name: "Lead",
  status: "NEW",
  created_at: "2026-12-27T00:00:00.000Z",
  ...partial,
});

test("pipeline counts stages, open types and hot order", () => {
  const pipeline = summarizeEnquiries([
    enquiry({ id: "new-old", created_at: "2026-12-20T00:00:00.000Z" }),
    enquiry({ id: "qualified", status: "QUALIFIED", enquiry_type: "FILM_LICENSING", created_at: "2026-12-26T00:00:00.000Z" }),
    enquiry({ id: "closed", status: "CLOSED" }),
    enquiry({ id: "service", status: "IN_REVIEW", enquiry_type: "MEDIA_SERVICES" }),
  ]);
  assert.equal(pipeline.total, 4);
  assert.equal(pipeline.open, 3);
  assert.deepEqual(pipeline.byStage, { NEW: 1, IN_REVIEW: 1, QUALIFIED: 1, CLOSED: 1 });
  assert.equal(pipeline.hotLeads[0].id, "qualified");
  assert.equal(pipeline.hotLeads[1].id, "new-old");
  assert.equal(pipeline.openByType.find((t) => t.type === "BUYER_ACCESS")?.count, 1);
});

test("story revenue counts captured only", () => {
  const story = summarizeStoryPayments([
    { amountPaise: 99900, paymentStatus: "captured", creditStatus: "available", consumedConceptId: null },
    { amountPaise: 99900, paymentStatus: "created", creditStatus: null, consumedConceptId: null },
    { amountPaise: 99900, paymentStatus: "captured", creditStatus: "consumed", consumedConceptId: "c1" },
  ]);
  assert.equal(story.capturedCount, 2);
  assert.equal(story.capturedPaise, 199800);
  assert.equal(story.paidAwaitingSubmission, 1);
});

test("waiting label and INR format", () => {
  const now = new Date("2026-12-27T12:00:00.000Z");
  assert.equal(waitingLabel("2026-12-27T01:00:00.000Z", now), "today");
  assert.equal(waitingLabel("2026-12-24T01:00:00.000Z", now), "waiting 3 days");
  assert.equal(formatInr(19800), "₹198");
  assert.equal(formatInr(99900), "₹999");
});

test("channels point at the money action, never invent counts", () => {
  const pipeline = summarizeEnquiries([enquiry({})]);
  const channels = buildSalesChannels({
    loop: { rentals: 2, activeSubscribers: 2, users: 4, waitingAtPlan: 2, planNoRent: 0 },
    pipeline,
    story: { capturedCount: 0, capturedPaise: 0, paidAwaitingSubmission: 0 },
    storyPendingReview: 0,
    blockedFilms: 2,
    liveFilms: 1,
  });
  assert.equal(channels[0].hot, true);
  assert.match(channels[0].action, /waiting at the plan step/);
  assert.equal(channels.find((c) => c.id === "buyers")?.hot, true);
  assert.equal(channels.find((c) => c.id === "services")?.hot, false);
  assert.match(channels.find((c) => c.id === "films")?.line ?? "", /1 live on Loop · 2 blocked/);
});
