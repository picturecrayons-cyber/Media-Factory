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

test("agreement owner access follows title ownership even when the profile has an internal role", () => {
  const service = read("./agreement-drafts.ts");
  const desk = read("../../components/bridge/agreement-desk.tsx");
  const title = read("../../routes/title.$id.tsx");
  assert.ok(service.includes("const isOwner = title.owner_user_id === actor.userId;"));
  assert.ok(desk.includes("const isOwner = title.ownerUserId === actor.userId;"));
  assert.ok(title.includes("actor.userId === titleQ.data?.title?.ownerUserId"));
  assert.ok(title.includes("{ownerTurn ? ("));
});

test("organisation billing, payout and KYC details are collapsed by default", () => {
  const account = read("../../components/bridge/organization-profile-section.tsx");
  assert.ok(!account.includes("<details open={!completeness.invoiceReady}"));
  assert.ok(!account.includes("<details open={!completeness.payoutReady}"));
  assert.ok(account.includes("<summary className=\"cursor-pointer text-xs font-semibold uppercase tracking-wider text-muted\">5 · ID / KYC documents</summary>"));
});
