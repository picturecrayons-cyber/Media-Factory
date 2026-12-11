import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("./catalog.ts", import.meta.url), "utf8");

test("every public catalogue query is constrained by the authoritative Bridge projection", () => {
  assert.equal((source.match(/from public\\.public_loop_catalog\\(\\)/g) || []).length >= 4, true);
  assert.match(source, /join loop_titles l on l\\.id = eligible\\.id and l\\.bridge_title_id = eligible\\.bridge_title_id/);
  assert.match(source, /join bridge_loop_publications p on p\\.loop_title_id = l\\.id and p\\.bridge_title_id = l\\.bridge_title_id/);
});

test("title details and related titles re-check public catalogue eligibility", () => {
  assert.equal((source.match(/exists \\(select 1 from public\\.public_loop_catalog\\(\\) authorized where authorized\\.id = l\\.id\\)/g) || []).length, 2);
});

test("playback entitlement is denied before FREE or paid entitlement checks when publication is ineligible", () => {
  const guard = source.indexOf("select id from public.public_loop_catalog() where id =");
  const freeAccess = source.indexOf('if (title.access_tier === "FREE")');
  assert.ok(guard >= 0 && freeAccess > guard);
  assert.match(source.slice(guard, freeAccess), /if \\(!eligible\\.length\\)/);
});
