import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./catalog.ts", import.meta.url), "utf8");

test("every public Loop catalogue path uses the authoritative Bridge authorization projection", () => {
  assert.equal((source.match(/public\\.public_loop_catalog\\(\\)/g) ?? []).length, 3);
  assert.equal((source.match(/p\\.window_start is not null/g) ?? []).length, 3);
  assert.equal((source.match(/p\\.window_end > now\\(\\)/g) ?? []).length, 3);
  assert.equal((source.match(/l\\.access_tier = 'TVOD'/g) ?? []).length, 3);
});

test("public Loop catalogue cannot fall back to null or expired publication windows", () => {
  assert.doesNotMatch(source, /p\\.window_start is null/);
  assert.doesNotMatch(source, /p\\.window_end is null/);
  assert.doesNotMatch(source, /p\\.window_end >= now\\(\\)/);
});
