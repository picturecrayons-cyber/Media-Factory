import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const api = readFileSync(new URL("./story-concept-api.ts", import.meta.url), "utf8");
const payments = readFileSync(new URL("./payments.ts", import.meta.url), "utf8");
const migration = readFileSync(
  new URL("../../../supabase/migrations/20261130120000_story_concept_sales_lifecycle.sql", import.meta.url),
  "utf8",
);

test("curation requires captured payment and explicit reviewer start", () => {
  assert.match(api, /current\.payment_status !== "PAID"/);
  assert.match(api, /review_status = 'IN_REVIEW'/);
  assert.match(api, /review_status = 'NOT_STARTED' and refund_requested_at is null/);
  assert.match(api, /recordStoryConceptOutcome/);
});

test("SLA begins only after paid intake completion and is paused for information requests", () => {
  assert.match(api, /payment_status = 'PAID'[\s\S]*intake_completed_at is null/);
  assert.match(api, /sla_clock_started_at = now\(\)/);
  assert.match(api, /review_due_at = \$\{dueAt\}/);
  assert.match(api, /review_due_at = \$\{adjustedDueAt\}/);
  assert.match(api, /review_paused_seconds = review_paused_seconds \+/);
});

test("refund request and review start serialize through the submission row", () => {
  assert.match(payments, /set refund_requested_at=now\(\)[\s\S]*review_status='NOT_STARTED'/);
  assert.match(api, /review_status = 'NOT_STARTED' and refund_requested_at is null/);
  assert.match(payments, /eventName === "refund\.processed"/);
  assert.match(payments, /processStoryConceptRefundWebhook/);
  assert.ok(payments.includes('eventName === "payment.failed"'));
  assert.ok(payments.includes('eventName === "payment.captured"'));
});

test("customer responses hide internal reviewer notes; finance report excludes unverified orders", () => {
  assert.match(api, /admin_notes: includeInternal \? r\.admin_notes : null/);
  assert.match(api, /mapConcept\(r\)/);
  assert.match(api, /assertPermission\(actor, "finance\.read"\)/);
  assert.match(api, /p\.verified_at is not null/);
  assert.match(api, /netCollectedPaise/);
});

test("customer checkout is locked to the approved fee and Story Concept-specific GST rate", () => {
  assert.match(payments, /subtotalPaise !== 149900/);
  assert.match(payments, /service_code=\$1/);
  assert.match(payments, /STORY_CONCEPT_NETWORK_SUBMISSION/);
});

test("Finance can configure service-specific GST without overwriting global INR tax rates", () => {
  const finance = readFileSync(new URL("./commercial-admin.ts", import.meta.url), "utf8");
  assert.match(finance, /serviceCode: z\.string\(\)\.min\(1\)\.max\(100\)\.optional\(\)/);
  assert.match(finance, /service_code is not distinct from \$1/);
  assert.match(finance, /created_by,service_code/);
  const genericRevenue = readFileSync(new URL("./service-revenue.ts", import.meta.url), "utf8");
  assert.match(genericRevenue, /service_code is null/);
});

test("review and refund event ledgers are server-only under RLS", () => {
  assert.match(migration, /alter table public\.bridge_story_concept_review_events enable row level security/);
  assert.match(migration, /alter table public\.bridge_story_concept_refunds enable row level security/);
  assert.match(migration, /revoke all on table public\.bridge_story_concept_review_events from public, anon, authenticated/);
  assert.match(migration, /revoke all on table public\.bridge_story_concept_refunds from public, anon, authenticated/);
});
