import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("Business is one step: legal/evidence hidden until owner signs", () => {
  const desk = read("../../components/bridge/workflow-desk.tsx");
  assert.ok(desk.includes("const agreementSigned"));
  assert.ok(desk.includes("After signature · legal review"));
  const signedAt = desk.indexOf("{agreementSigned ? (");
  const legalAt = desk.indexOf('input("Legal review note"');
  const evidenceAt = desk.indexOf("Evidence &amp; records");
  assert.ok(signedAt > -1 && legalAt > signedAt, "legal review only after signature");
  assert.ok(evidenceAt > signedAt, "evidence only after signature");
  assert.ok(desk.includes("Next movement: owner sign cheyyanam"));
});

test("each title stage is its own page, no stacked title card", () => {
  const title = read("../../routes/title.$id.tsx");
  assert.ok(title.includes('stage !== "Prepare"'));
  assert.ok(title.includes('stage === "Prepare" ? ('));
  assert.ok(title.includes("window.scrollTo({ top: 0 })"));
  assert.ok(title.includes('!buyerView && stage === "Prepare"'));
});

test("owner licence desk shows only a pending proposal step", () => {
  const desk = read("../../components/bridge/title-license-desk.tsx");
  assert.ok(desk.includes("pendingProposal"));
  assert.ok(desk.includes('section === "business" && !licenses.isPending && !licenses.isError && !pendingProposal'));
});
