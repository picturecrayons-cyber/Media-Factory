import { test } from "node:test";
import assert from "node:assert/strict";
import {
  validateOfflinePayment,
  paidPlanConflict,
  orgVerificationLabel,
  ORG_QUEUE_EMPTY_MESSAGE,
} from "./users-access-safeguards.ts";

const ok = {
  amountRupees: 50000, gstRupees: 9000, paidOn: "2026-12-19",
  paymentReference: "UPI-123456", evidenceConfirmed: true,
};

test("valid offline payment passes", () => {
  assert.equal(validateOfflinePayment(ok, "2026-12-20"), null);
});
test("reference and evidence are mandatory", () => {
  assert.match(validateOfflinePayment({ ...ok, paymentReference: "" }, "2026-12-20")!, /reference/);
  assert.match(validateOfflinePayment({ ...ok, evidenceConfirmed: false }, "2026-12-20")!, /evidence/);
});
test("GST must be 18% and date cannot be future", () => {
  assert.match(validateOfflinePayment({ ...ok, gstRupees: 0 }, "2026-12-20")!, /18%/);
  assert.match(validateOfflinePayment({ ...ok, paidOn: "2026-12-21" }, "2026-12-20")!, /future/);
  assert.match(validateOfflinePayment({ ...ok, amountRupees: 0, gstRupees: 0 }, "2026-12-20")!, /greater/);
});
test("duplicate reference blocked; replacement needs confirmation", () => {
  const existing = { planName: "Bridge paid plan", amountPaise: 5000000, gstPaise: 900000, paidOn: "2026-12-19", paymentReference: "UPI-123456" };
  assert.match(paidPlanConflict(existing, "UPI-123456", true)!, /already recorded/);
  assert.match(paidPlanConflict(existing, "UPI-999999", false)!, /already marked paid/);
  assert.equal(paidPlanConflict(existing, "UPI-999999", true), null);
  assert.equal(paidPlanConflict(null, "UPI-1", false), null);
});
test("org states stay distinct; empty queue is not all-verified", () => {
  assert.match(orgVerificationLabel("not_submitted"), /Not submitted/);
  assert.match(orgVerificationLabel("rejected"), /resubmission/);
  assert.match(ORG_QUEUE_EMPTY_MESSAGE, /does not mean every organisation is verified/);
});
