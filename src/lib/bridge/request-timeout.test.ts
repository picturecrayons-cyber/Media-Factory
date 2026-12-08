import test from "node:test";
import assert from "node:assert/strict";
import { RequestTimeoutError, withRequestTimeout } from "./request-timeout.ts";

test("request timeout rejects instead of reporting an empty result", async () => {
  await assert.rejects(
    withRequestTimeout(() => new Promise<never>(() => {}), 5, "Creator title list"),
    (error: unknown) => error instanceof RequestTimeoutError && /Creator title list/.test(error.message),
  );
});

test("request timeout preserves successful values", async () => {
  assert.deepEqual(await withRequestTimeout(async () => [1, 2, 3], 100, "Creator title list"), [1, 2, 3]);
});

test("request timeout preserves the original request error", async () => {
  await assert.rejects(
    withRequestTimeout(async () => { throw new Error("upstream unavailable"); }, 100, "Creator title list"),
    /upstream unavailable/,
  );
});
