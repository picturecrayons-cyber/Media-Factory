import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

// Abijith, 2026-12-19: done work and to-do work must not sit on the
// front with the same weight. Completed collapses/hides, only the
// next step stays prominent.
test("completed steps collapse, only next stays prominent", () => {
  const ia = read("../../components/bridge/ia-clarity.tsx");
  assert.ok(ia.includes("DoneCollapse"), "shared done-collapse exists");
  assert.ok(ia.includes('steps.filter((step) => step.state !== "done")'), "stepper front shows remaining only");
  assert.ok(ia.includes("✓ Completed — nothing pending here."), "all-done is one muted line");

  const panel = read("../../components/bridge/intelligent-automation-panel.tsx");
  assert.ok(panel.includes("progress.steps.filter((s) => !s.done)"), "film card lists pending steps only");
  assert.ok(panel.includes("pendingMigrations.length ? ("), "zero-count bulk buttons hide, never greyed");
  assert.ok(panel.includes("proposalsToSend.length ? ("), "sent proposals button disappears");
  assert.ok(panel.includes("testTitles.length ? ("), "archived test titles button disappears");

  const queue = read("../../components/bridge/next-actions.tsx");
  assert.ok(queue.includes("index === 0"), "first Do next item is the prominent one");
  assert.ok(queue.includes("opacity-80"), "later queue items are compact and muted");

  const notes = read("../../components/bridge/notifications-panel.tsx");
  assert.ok(notes.includes("doneItems"), "read/done notifications collapse");
  assert.ok(notes.includes("done / read"), "done line is honest, nothing deleted");
  assert.ok(notes.includes("activeItems.slice(0, VISIBLE_COUNT)"), "front shows needing-attention only");
  assert.ok(
    notes.split("doneItems.map")[1]?.includes("item.message"),
    "expanded done/read items keep their message text",
  );

  const card = read("../../components/bridge/film-status-card.tsx");
  assert.ok(card.includes('stage.id === "licensed"'), "ready & licensed stage collapses by default");
  assert.ok(card.includes("channel.completenessPercent < 100"), "100% submission bar hides when complete");
});
