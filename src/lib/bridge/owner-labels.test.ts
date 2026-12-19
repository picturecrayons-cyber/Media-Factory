import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const title = readFileSync(new URL("../../routes/title.$id.tsx", import.meta.url), "utf8");
const desk = readFileSync(new URL("../../components/bridge/title-license-desk.tsx", import.meta.url), "utf8");

test("owner title view shows plain status, internal gates internal-only", () => {
  assert.match(title, /With Bridge for review/);
  assert.match(title, /const statusLabel = internalView \? title\.status : plainStatus/);
  assert.match(title, /\{internalView \? \(\s*<div[^>]*aria-label="Publish gate summary"/);
  assert.doesNotMatch(desk, /mandatory|Super Admin|destination readiness/);
});
