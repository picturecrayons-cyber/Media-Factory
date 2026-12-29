import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { filmFlowSteps, filmWaitingOn, plainStatusLabel, statusOutcome } from "./ia-clarity.ts";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("one outcome language: completed, accepted, rejected, pending, waiting", () => {
  assert.equal(statusOutcome("DELIVERED"), "completed");
  assert.equal(statusOutcome("LICENSING_READY"), "completed");
  assert.equal(statusOutcome("OWNER_ACCEPTED"), "accepted");
  assert.equal(statusOutcome("SIGNED"), "accepted");
  assert.equal(statusOutcome("VALID"), "accepted");
  assert.equal(statusOutcome("REJECTED"), "rejected");
  assert.equal(statusOutcome("CHANGES_REQUESTED"), "rejected");
  assert.equal(statusOutcome("SENT"), "waiting");
  assert.equal(statusOutcome("RIGHTS_REVIEW"), "pending");
  assert.equal(statusOutcome("closed"), "completed");
  assert.equal(plainStatusLabel("RIGHTS_REVIEW"), "With Bridge for rights review");
  assert.equal(plainStatusLabel("SENT"), "Sent — waiting for signature");
});

test("rejected agreement returns to Super Admin, never waits on owner", () => {
  const steps = filmFlowSteps({ licenceStatus: "CHANGES_REQUESTED", published: false, ready: false });
  assert.equal(steps[1].state, "rejected");
  assert.equal(filmWaitingOn(steps), "super_admin");
});

test("status badge + next owner on every dashboard surface", () => {
  const ia = read("../../components/bridge/ia-clarity.tsx");
  for (const label of ["✓ Completed", "✓ Accepted", "✕ Rejected", "○ Pending", "StatusBadge", "StatusLine", "completed{label"]) {
    assert.ok(ia.includes(label) || read("./ia-clarity.ts").includes(label), label);
  }
  for (const file of [
    "../../components/bridge/film-status-card.tsx",
    "../../components/bridge/agreement-desk.tsx",
    "../../components/bridge/workflow-desk.tsx",
    "../../components/bridge/invitations-desk.tsx",
    "../../components/bridge/channel-board.tsx",
    "../../routes/title.$id.tsx",
  ]) {
    assert.ok(read(file).includes("StatusBadge"), file);
  }
});

test("done clutter hidden: legal form only while legal is pending", () => {
  const workflow = read("../../components/bridge/workflow-desk.tsx");
  assert.ok(workflow.includes("const legalDone"), "legal completed state exists");
  assert.ok(workflow.includes("!showPrimaryApprove && !legalDone"), "legal form hidden once approved");
  assert.ok(workflow.includes("!gates?.licenceProposed"), "legal hidden while owner holds agreement");
  assert.ok(workflow.includes("Legal approved"), "completed legal status shown");
  const agreement = read("../../components/bridge/agreement-desk.tsx");
  assert.ok(agreement.includes("✓ Completed: agreement signed"), "signed agreement collapsed");
  assert.ok(agreement.includes("⏳ Waiting: agreement with owner"), "waiting agreement collapsed");
  const title = read("../../routes/title.$id.tsx");
  assert.ok(!title.includes("internalView ? title.status"), "raw status never stands alone");
  assert.ok(title.includes("✓ Completed"), "gate chips use completed language");
});

test("owner Loop revenue never presents read failure or 200-cap sample as complete totals", () => {
  const desk = read("../../components/bridge/owner-loop-revenue.tsx");
  assert.ok(desk.includes("revenueUnavailable: revenue === null"));
  assert.ok(desk.includes("const revenueReadFailed"));
  assert.ok(desk.includes("const revenueTruncated"));
  assert.ok(desk.includes(">= 200"));
  assert.ok(desk.includes("const totalsIncomplete = revenueReadFailed || revenueTruncated"));
  assert.ok(desk.includes('totalsIncomplete ? "Incomplete" : money(capturedTotal)'));
  assert.ok(desk.includes('totalsIncomplete ? "Incomplete" : money(ownerGross)'));
  assert.ok(desk.includes("they are not ₹0"));
  assert.ok(desk.includes("200+ shown (more may exist)"));
});

test("returned films surface first on owner dashboard", () => {
  const card = read("../../components/bridge/film-status-card.tsx");
  assert.ok(card.includes("Returned — needs your fix"));
  assert.ok(card.includes('"REJECTED", "CHANGES_REQUESTED"'));
  assert.ok(card.includes("completed —"));
});

test("Super Admin owner desk does not offer duplicate assignment or acceptance", () => {
  const desk = read("../../components/bridge/admin-desks.tsx");
  assert.ok(desk.includes("const ownerRecordPresent = Boolean(status?.ownerUserId)"));
  assert.ok(desk.includes("const ownerAccountExists = ownerRecordPresent && Boolean(status?.ownerEmail)"));
  assert.ok(desk.includes("const ownerAssigned = ownerAccountExists"));
  assert.ok(desk.includes("const invitePending = Boolean(status?.pendingEmail)"));
  assert.ok(desk.includes("const ownerVerified = ownerAssigned && Boolean(status?.emailVerified)"));
  assert.ok(desk.includes("const ownerAccepted = [\"OWNER_ACCEPTED\""));
  assert.ok(desk.includes("assignmentComplete ?"));
  assert.ok(desk.includes("Assignment is paused to prevent duplicate invitations."));
  assert.ok(desk.includes("invitePending ?"));
  // Resend must fail closed on loading/error and after completion, even if a
  // stale pendingEmail is still present in cached owner status.
  assert.ok(desk.includes("const canResendInvite = invitePending && !ownersQ.isPending && !ownersQ.isError && !assignmentComplete"));
  assert.ok(desk.includes("{canResendInvite ? ("));
  assert.ok(!desk.includes("{invitePending ? (\n                <Button"));
  const stepper = read("../../components/bridge/ia-clarity.tsx");
  assert.ok(stepper.includes("const current = remaining[0]"));
  assert.ok(stepper.includes("Only the action that can be taken now is shown."));
  assert.ok(!stepper.includes("remaining.map((step, i)"));
});


test("creator dashboard avoids duplicate empty-inbox labels and unexplained step numbers", () => {
  const notifications = read("../../components/bridge/notifications-panel.tsx");
  const selling = read("../../components/bridge/dashboard-selling.tsx");
  const creator = read("../../routes/creator.tsx");
  assert.ok(!notifications.includes('items.length > 0 && badge === 0'));
  assert.ok(!selling.includes("2 · Choose one"));
  assert.ok(!selling.includes("3 · Manage"));
  assert.ok(creator.includes(">Storage plans</p>"));
});
