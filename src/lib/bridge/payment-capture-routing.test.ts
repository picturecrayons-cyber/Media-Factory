import test from "node:test";
import assert from "node:assert/strict";
import { resolveCapturedPaymentFlow } from "./payment-capture-routing.ts";

test("service-order captures use service fulfilment", () => {
  assert.equal(resolveCapturedPaymentFlow("service_order"), "service_order");
});

test("title licences and unknown purposes retain the standard handler", () => {
  assert.equal(resolveCapturedPaymentFlow("title_license"), "standard");
  assert.equal(resolveCapturedPaymentFlow(null), "standard");
  assert.equal(resolveCapturedPaymentFlow(undefined), "standard");
  assert.equal(resolveCapturedPaymentFlow("unknown"), "standard");
});
