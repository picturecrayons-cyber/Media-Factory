import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { commandChain } from "./intelligent-automation.ts";

const panel = readFileSync(new URL("../../components/bridge/intelligent-automation-panel.tsx", import.meta.url), "utf8");
const titles = readFileSync(new URL("./titles.ts", import.meta.url), "utf8");

test("bulk archive never runs inside one-click chain", () => {
  assert.deepEqual(commandChain({ pendingMigrations: 0, proposalsToSend: 0, ownersToRemind: 0, testTitlesToArchive: 12 }), []);
  assert.ok(!panel.includes('"archive-test-titles": archiveAllRaw'));
});

test("archive and proposals require reviewed confirmation", () => {
  assert.match(panel, /Archive these/);
  assert.match(panel, /testTitles\.map\(\(t\) => `• \$\{t\.name\} \(\$\{t\.status\}\)`\)/);
  assert.match(panel, /not accepted until each owner reviews and signs/);
  assert.match(panel, /legal approval and publish remain separate/);
});

test("server skips protected titles in bulk archive", () => {
  assert.match(titles, /PROTECTED_TITLE_STATUSES\.has\(title\.status\)/);
  assert.match(titles, /title\.archived_test_cleanup/);
});
