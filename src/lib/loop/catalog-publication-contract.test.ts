import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./catalog.ts", import.meta.url), "utf8");
const count = (value: string) => source.split(value).length - 1;

test("every public Loop catalogue path uses the authoritative Bridge authorization projection", () => {
  assert.equal(count("public.public_loop_catalog()"), 3);
  assert.equal(count("p.window_start is not null"), 3);
  assert.equal(count("p.window_end > now()"), 3);
  assert.equal(count("l.access_tier = 'TVOD'"), 3);
});

test("public Loop catalogue cannot fall back to null or expired publication windows", () => {
  assert.equal(source.includes("p.window_start is null"), false);
  assert.equal(source.includes("p.window_end is null"), false);
  assert.equal(source.includes("p.window_end >= now()"), false);
});
