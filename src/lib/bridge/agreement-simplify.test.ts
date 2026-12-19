import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("agreement: one primary Send to owner, plain confirm checkboxes", () => {
  const desk = read("../../components/bridge/agreement-desk.tsx");
  assert.ok(desk.includes("1 · Check details"));
  assert.ok(desk.includes("2 · Tick only what is truly confirmed"));
  assert.ok(desk.includes("3 · Send"));
  assert.ok(desk.includes('"Sending…" : "Send to owner"'));
  assert.equal(desk.split("hierarchy.primary").length - 1, 2, "Send + owner Accept & sign only");
  assert.ok(!desk.includes("Unresolved [CONFIRM] items"), "no raw confirm textarea");
  assert.ok(!desk.includes("Prepare agreement draft"), "prepare is not a separate confusing step");
  assert.ok(desk.includes("confirmations: []"), "send only after every box is ticked");
  assert.ok(desk.includes("Still needed:"));
});

test("agreement: no duplicate licence proposal, evidence hidden by default", () => {
  const workflow = read("../../components/bridge/workflow-desk.tsx");
  assert.ok(!workflow.includes("Send licence proposal to owner"), "duplicate proposal section removed");
  const evidence = workflow.indexOf("Evidence &amp; records — only if needed (tap to open)");
  assert.ok(evidence > workflow.indexOf("<AgreementDesk"), "evidence sits below the agreement");
  const detailsOpen = workflow.lastIndexOf("<details", evidence);
  assert.ok(!workflow.slice(detailsOpen, evidence).includes("open"), "evidence closed by default");
});

test("agreement: prefilled owner, term + chain selectors, no typing", () => {
  const desk = read("../../components/bridge/agreement-desk.tsx");
  assert.ok(desk.includes("prefillOwnerName"));
  assert.ok(desk.includes("Licence term select cheyyuka"));
  assert.ok(desk.includes("[1, 3, 5]"));
  assert.ok(desk.includes("Chain-of-title basis select cheyyuka"));
  assert.ok(!desk.includes('field("Owner name'), "owner not typed");
  assert.ok(!desk.includes('field("Licence start date"'), "dates not typed");
  const workflow = read("../../components/bridge/workflow-desk.tsx");
  assert.ok(workflow.includes("prefillOwnerName={workflow.data?.owner"));
});
