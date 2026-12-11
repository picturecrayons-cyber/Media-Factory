import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("./catalog.ts", import.meta.url), "utf8");

test("every public catalogue query is constrained by the authoritative Bridge projection", () => {
  assert.equal((source.match(/join public\\.public_loop_catalog\\(\\) eligible on eligible\\.id = l\\.id and eligible\\.bridge_title_id = l\\.bridge_title_id/g) || []).length, 3);
  assert.equal((source.match(/join bridge_loop_publications p on p\\.loop_title_id = l\\.id and p\\.bridge_title_id = l\\.bridge_title_id/g) || []).length, 3);
});

test("title details and related titles join only authoritative Bridge-approved catalogue projections", () => {\n  const detail = source.slice(source.indexOf("export const getLoopTitleDetails"), source.indexOf("export const checkPlaybackEntitlement"));\n  assert.equal((detail.match(/join public\\.public_loop_catalog\\(\\) eligible/g) || []).length, 2);\n  assert.equal((detail.match(/exists \\(select 1 from public\\.public_loop_catalog/g) || []).length, 0);\n});\n\ntest("playback entitlement is denied before FREE or paid entitlement checks when publication is ineligible", () => {
  const guard = source.indexOf("select id from public.public_loop_catalog() where id =");
  const freeAccess = source.indexOf('if (title.access_tier === "FREE")');
  assert.ok(guard >= 0 && freeAccess > guard);
  assert.match(source.slice(guard, freeAccess), /if \(!eligible\.length\)/);
});
