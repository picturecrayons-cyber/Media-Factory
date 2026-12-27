import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import {
  buildLoopBusinessHeaders,
  loopBusinessEndpoint,
  LOOP_BUSINESS_BODY,
} from "./loop-business-core.ts";

test("loop business headers sign the exact endpoint body", () => {
  const headers = buildLoopBusinessHeaders("paired-secret", "1795910400");
  const expected = createHmac("sha256", "paired-secret")
    .update("1795910400." + LOOP_BUSINESS_BODY)
    .digest("hex");
  assert.equal(headers["x-loop-signature"], expected);
  assert.equal(headers["x-loop-timestamp"], "1795910400");
  assert.throws(() => buildLoopBusinessHeaders("  "));
});

test("loop business endpoint defaults to Loop production and rejects unsafe overrides", () => {
  assert.equal(loopBusinessEndpoint(), "https://crayonsloop.in/api/bridge/business");
  assert.equal(
    loopBusinessEndpoint("https://crayonsloop.in/api/bridge/business"),
    "https://crayonsloop.in/api/bridge/business",
  );
  assert.throws(() => loopBusinessEndpoint("http://crayonsloop.in/api/bridge/business"));
  assert.throws(() => loopBusinessEndpoint("https://crayonsloop.in/api/other"));
});
