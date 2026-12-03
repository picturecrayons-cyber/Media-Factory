import test from "node:test";
import assert from "node:assert/strict";
import { RequestTimeoutError, withTimeout } from "./with-timeout.ts";

test("returns a request that completes before the deadline", async () => {
  assert.equal(await withTimeout(Promise.resolve("ok"), 100, "Timed out."), "ok");
});

test("rejects a stalled request with a typed timeout", async () => {
  await assert.rejects(
    withTimeout(new Promise<string>(() => undefined), 5, "Sign in timed out."),
    (error: unknown) => error instanceof RequestTimeoutError &&
      error.message === "Sign in timed out." &&
      error.code === "REQUEST_TIMEOUT",
  );
});

test("preserves the original request failure", async () => {
  const failure = new Error("provider unavailable");
  await assert.rejects(withTimeout(Promise.reject(failure), 100, "Timed out."), failure);
});

test("does not cancel or mutate the underlying request after timeout", async () => {
  let completed = false;
  const request = new Promise<string>((resolve) => {
    setTimeout(() => { completed = true; resolve("late"); }, 20);
  });
  await assert.rejects(withTimeout(request, 2, "Timed out."), RequestTimeoutError);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(completed, true);
});
