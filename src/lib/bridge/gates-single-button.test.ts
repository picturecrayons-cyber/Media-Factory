import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

// Abijith, 2026-12-19: the 4 release-gate buttons become ONE button.
test("one certify-all button, then publish", () => {
  const desk = read("../../components/bridge/workflow-desk.tsx");
  assert.ok(desk.includes("Certify all gates & Publish to Loop →"), "single explicit certify+publish");
  assert.ok(desk.includes("Certify all gates ✓"), "certify-only when no valid grant yet");
  assert.ok(!desk.includes("Certify OTT preparation READY\""), "no separate OTT button");
  assert.ok(!desk.includes("Approve editorial curation\""), "no separate curation button");
  assert.ok(desk.includes("for (const gate of pendingGates)"), "pending gates certify in order, each audited");
  assert.ok(desk.includes("Checked master, poster, metadata and delivery package"), "note prefilled, no typing");
  assert.ok(desk.includes("All 4 gates certified"), "done gates collapse to one line");
  assert.ok(desk.includes("pendingGates.length === 0"), "publish button only after gates done");
});
