import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadTick, loadTicks, saveTick, saveTicks, tickKey } from "./tick-persist.ts";

function fakeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  };
}

test("tick persists per user + title and un-tick saves too", () => {
  const storage = fakeStorage();
  const key = tickKey("user-1", "title-1", "owner-declaration");
  assert.equal(loadTick(key, storage), false);
  saveTick(key, true, storage);
  assert.equal(loadTick(key, storage), true, "return visit is pre-ticked");
  assert.equal(loadTick(tickKey("user-2", "title-1", "owner-declaration"), storage), false, "other user not pre-ticked");
  assert.equal(loadTick(tickKey("user-1", "title-2", "owner-declaration"), storage), false, "other title not pre-ticked");
  saveTick(key, false, storage);
  assert.equal(loadTick(key, storage), false, "un-tick is remembered");
});

test("confirmation ticks persist, unknown items dropped", () => {
  const storage = fakeStorage();
  const key = tickKey("admin-1", "title-1", "agreement-confirmations");
  saveTicks(key, ["a", "stale-item"], storage);
  assert.deepEqual(loadTicks(key, ["a", "b"], storage), ["a"]);
});

test("declaration + agreement confirmations use persisted ticks", () => {
  const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
  assert.ok(read("../../routes/title.$id.tsx").includes("usePersistedTick(tickKey(userId, titleId"));
  assert.ok(!read("../../routes/submit-film.tsx").includes("usePersistedTick"), "new film declaration is fresh, never carried from another film");
  assert.ok(read("../../components/bridge/agreement-desk.tsx").includes("usePersistedTicks"));
});
