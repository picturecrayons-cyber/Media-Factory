import assert from "node:assert/strict";
import test from "node:test";
import { buildNextActions, plainBlockerStep, type NextActionsInput } from "./next-actions.ts";

const empty: NextActionsInput = {
  publishRequests: [],
  titles: [],
  storyPending: [],
  storyPaymentsAwaitingSubmission: 0,
  newEnquiries: [],
  organisationQueueCount: 0,
  organisationEnabled: true,
  storyMigrationApplied: true,
};

test("empty data gives no fake actions", () => {
  assert.deepEqual(buildNextActions(empty), []);
});

test("publish request and paid story come before enquiries", () => {
  const actions = buildNextActions({
    ...empty,
    publishRequests: [{ titleId: "t1", titleName: "Malayalakkara Residency" }],
    titles: [{ id: "t1", name: "Malayalakkara Residency", status: "RIGHTS_REVIEW", ready: false, published: false, blockers: ["A matching rights grant and explicit publication dimensions are required"] }],
    storyPending: [{ id: "s1", titleName: "New Story", paid: true }],
    newEnquiries: [{ id: "e1", category: "Buyer", contactName: "Asha" }],
  });
  assert.equal(actions[0].id, "publish-request-t1");
  assert.match(actions[0].why, /Business tab/);
  assert.equal(actions[1].id, "story-s1");
  assert.equal(actions[2].id, "enquiry-e1");
  // Blocked title with a publish request is not duplicated.
  assert.equal(actions.filter((a) => a.id === "title-blocked-t1").length, 0);
});

test("ready unpublished film asks to publish; published film is silent", () => {
  const actions = buildNextActions({
    ...empty,
    titles: [
      { id: "a", name: "Ready Film", status: "LICENSING_READY", ready: true, published: false, blockers: [] },
      { id: "b", name: "Live Film", status: "LICENSED", ready: true, published: true, blockers: [] },
    ],
  });
  assert.deepEqual(actions.map((a) => a.id), ["publish-ready-a"]);
});

test("plain blocker steps name the exact tab", () => {
  assert.match(plainBlockerStep("OTT preparation is not certified READY"), /Distribution tab/);
  assert.match(plainBlockerStep("Legal approval must reference the active rights grant"), /Business tab/);
});

test("test stories hidden; every action names who acts next", () => {
  const actions = buildNextActions({ ...empty,
    storyPending: [{ id: "x", titleName: "test story", paid: false }, { id: "y", titleName: "Real Story", paid: true }] });
  assert.deepEqual(actions.map((a) => a.id), ["story-y"]);
  assert.equal(actions[0].actor, "super_admin");
  assert.equal(actions[0].flow, "returned");
});

import { filmFlowSteps, filmWaitingOn } from "./ia-clarity.ts";
test("film stepper: sent waits on owner, signed returns to Super Admin", () => {
  const sent = filmFlowSteps({ licenceStatus: "PENDING_OWNER_ACCEPTANCE", published: false, ready: false });
  assert.equal(filmWaitingOn(sent), "owner");
  const signed = filmFlowSteps({ licenceStatus: "OWNER_ACCEPTED", published: false, ready: false });
  assert.equal(filmWaitingOn(signed), "super_admin");
  assert.equal(signed[2].state, "current");
});
