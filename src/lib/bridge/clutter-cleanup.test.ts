import assert from "node:assert/strict";
import test from "node:test";
import { dedupeAssets, dedupeNotifications, dedupeTitles } from "./clutter-cleanup.ts";

test("same master three times shows once with duplicate count", () => {
  const master = { kind: "master", contentType: "video/mp4", byteSize: 39675600000, verified: true };
  const result = dedupeAssets([
    { id: "a", ...master },
    { id: "b", ...master },
    { id: "c", ...master },
    { id: "d", kind: "screener", contentType: "video/mp4", byteSize: 170100000, verified: true },
  ]);
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].duplicateCount, 2);
  assert.equal(result.hiddenDuplicates, 2);
});

test("storage key identity wins over size", () => {
  const result = dedupeAssets([
    { id: "a", kind: "poster", key: "k/1.jpg", byteSize: 10 },
    { id: "b", kind: "poster", key: "k/1.jpg", byteSize: 10 },
    { id: "c", kind: "poster", key: "k/2.jpg", byteSize: 10 },
  ]);
  assert.equal(result.items.length, 2);
});

test("identical notifications collapse, unread kept", () => {
  const base = { category: "RIGHTS_REVIEW", title: "Rights review pending: X", message: "m", target_path: "/title/x" };
  const result = dedupeNotifications([
    { id: "1", ...base, read_at: "2026-12-19" },
    { id: "2", ...base, read_at: null },
    { id: "3", ...base, title: "Other", read_at: null },
  ]);
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].id, "2");
});

test("duplicate titles keep furthest-along, archived hidden", () => {
  const result = dedupeTitles([
    { id: "1", name: "Film A", language: "Malayalam", year: 2024, status: "DRAFT" },
    { id: "2", name: " film  a ", language: "malayalam", year: 2024, status: "RIGHTS_REVIEW" },
    { id: "3", name: "test", language: "Malayalam", year: 2024, status: "DRAFT", archivedAt: "2026-12-19" },
  ]);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].id, "2");
  assert.equal(result.hiddenDuplicates, 2);
});
