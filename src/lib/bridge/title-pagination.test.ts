import assert from "node:assert/strict";
import test from "node:test";
import { decodeTitleCursor, encodeTitleCursor, isTitleAfterCursor } from "./title-pagination.ts";

test("title cursor round-trips an ISO timestamp and id", () => {
  const cursor = { updatedAt: "2026-12-09T10:30:00.123456Z", id: "title-50" };
  assert.deepEqual(decodeTitleCursor(encodeTitleCursor(cursor)), cursor);
});

test("title cursor rejects malformed and oversized values", () => {
  assert.throws(() => decodeTitleCursor("not-a-cursor"), /Invalid title pagination cursor/);
  assert.throws(() => decodeTitleCursor("a".repeat(257)), /Invalid title pagination cursor/);
});

test("keyset boundary is stable for equal timestamps using descending id tie-breaker", () => {
  const cursor = { updatedAt: "2026-12-09T10:30:00.123456Z", id: "title-50" };
  assert.equal(isTitleAfterCursor({ updatedAt: cursor.updatedAt, id: "title-49" }, cursor), true);
  assert.equal(isTitleAfterCursor({ updatedAt: cursor.updatedAt, id: "title-51" }, cursor), false);
  assert.equal(isTitleAfterCursor({ updatedAt: "2026-12-09T10:30:00.123455Z", id: "title-99" }, cursor), true);
  assert.equal(isTitleAfterCursor({ updatedAt: "2026-12-09T10:30:00.123457Z", id: "title-01" }, cursor), false);
});
