import assert from "node:assert/strict";
import test from "node:test";
import { chooseNextAction, commandChain, filmProgress, licenceWindow, proposalNeedsSending } from "./intelligent-automation.ts";

test("do next prioritises migrations, then proposals, reminders, archive", () => {
  assert.equal(chooseNextAction({ pendingMigrations: 2, proposalsToSend: 3, ownersToRemind: 3, testTitlesToArchive: 5 }).kind, "apply-migrations");
  assert.equal(chooseNextAction({ pendingMigrations: 0, proposalsToSend: 3, ownersToRemind: 3, testTitlesToArchive: 5 }).kind, "send-proposals");
  assert.equal(chooseNextAction({ pendingMigrations: 0, proposalsToSend: 0, ownersToRemind: 2, testTitlesToArchive: 5 }).kind, "remind-owners");
  assert.equal(chooseNextAction({ pendingMigrations: 0, proposalsToSend: 0, ownersToRemind: 0, testTitlesToArchive: 5 }).kind, "archive-test-titles");
  assert.equal(chooseNextAction({ pendingMigrations: 0, proposalsToSend: 0, ownersToRemind: 0, testTitlesToArchive: 0 }).kind, "waiting");
});

test("proposal not resent while pending or accepted", () => {
  assert.equal(proposalNeedsSending(null), true);
  assert.equal(proposalNeedsSending("PENDING_OWNER_ACCEPTANCE"), false);
  assert.equal(proposalNeedsSending("OWNER_ACCEPTED"), false);
  assert.equal(proposalNeedsSending("REJECTED"), true);
});

test("film progress percent and next actor", () => {
  const p = filmProgress({ ownerAssigned: true, licenceStatus: "PENDING_OWNER_ACCEPTANCE", published: false });
  assert.equal(p.percent, 40);
  assert.match(p.nextActor, /Owner/);
  assert.equal(filmProgress({ ownerAssigned: true, licenceStatus: "OWNER_ACCEPTED", published: true }).percent, 100);
});

test("licence window defaults to term years", () => {
  const w = licenceWindow(3, new Date("2026-12-19T00:00:00Z"));
  assert.equal(w.windowEnd.slice(0, 10), "2029-12-19");
});

test("one-click command chain runs every safe step in order, human gates excluded", () => {
  const chain = commandChain({ pendingMigrations: 1, proposalsToSend: 2, ownersToRemind: 1, testTitlesToArchive: 12 });
  assert.deepEqual(chain.map((c) => c.kind), ["apply-migrations", "send-proposals", "remind-owners"], "bulk archive stays out of one-click chain");
  assert.deepEqual(commandChain({ pendingMigrations: 0, proposalsToSend: 0, ownersToRemind: 0, testTitlesToArchive: 0 }), []);
  // Proposals sent in this run also get reminded in this run.
  assert.deepEqual(commandChain({ pendingMigrations: 0, proposalsToSend: 2, ownersToRemind: 0, testTitlesToArchive: 0 }).map((c) => c.kind), ["send-proposals", "remind-owners"]);
});
