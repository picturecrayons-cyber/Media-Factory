import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { testTitleRoutingBlock } from "./test-title.ts";
import { channelBadge, routingReadiness } from "./channel-listings-logic.ts";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const full = { synopsis: "s", language: "Malayalam", year: 2024, runtimeMinutes: 120, posterKey: "p", masterKey: "m" };
const gates = { rightsValid: true, legalApproved: true, qcPassed: true };

test("test/internal titles are hard-blocked from routing, real titles are not", () => {
  for (const n of ["TEST Bridge ekdknkd", "test story", "TESTING", "INTERNAL TEST ONLY — OCI Storage E2E"])
    assert.match(testTitleRoutingBlock(n) ?? "", /routing to Loop, Buyers and Investors is blocked/, n);
  for (const n of ["Jananam 1947 Pranayam Thudarunnu", "Pranayam 1947", "Malayalakkara Residency", "ANJAAMVEDHAM", null, undefined, ""])
    assert.equal(testTitleRoutingBlock(n), null, String(n));
});

test("ready-to-route auto-check never passes a test title, however clean its gates", () => {
  const blocked = routingReadiness({ ...full, name: "TEST Bridge ekdknkd" }, gates);
  assert.equal(blocked.ready, false);
  assert.match(blocked.blockers[0], /Test\/internal title/);
  assert.equal(routingReadiness({ ...full, name: "Pranayam 1947" }, gates).ready, true);
  assert.equal(channelBadge(gates, "TEST Bridge ekdknkd").cleared, false);
  assert.equal(channelBadge(gates, "Pranayam 1947").cleared, true);
});

test("every routing write path enforces the exclusion server-side", () => {
  const channels = read("src/lib/bridge/channel-listings.ts");
  assert.match(channels, /data\.listed \? testTitleRoutingBlock\(title\.name\)/, "buyer/investor listing blocked");
  assert.match(channels, /rows\.filter\(\(row\) => !isObviousTestTitle\(row\.name\)\)/, "already-listed test titles hidden from private catalogue");
  assert.match(channels, /isObviousTestTitle\(listed\.name\)/, "enquiry on test listing blocked");

  const invites = read("src/lib/bridge/invite-mapping.ts");
  assert.match(invites, /routableIds/, "audience mapping filters test titles incl. old invites");
  assert.ok((invites.match(/testTitleRoutingBlock\(/g) ?? []).length >= 3, "map + role invite + Loop viewer invite blocked");
  assert.match(invites, /rows\.filter\(\(r: any\) => !isObviousTestTitle\(r\.name\)\)/, "mapped test titles hidden from buyer/investor");

  const loop = read("src/lib/bridge/loop-publication.ts");
  assert.match(loop, /testTitleRoutingBlock\(title\.name\)/, "Loop publish preflight blocked");

  const notifications = read("src/lib/bridge/notifications.ts");
  assert.match(notifications, /readyToRoute\.filter\(\(r\) => !isObviousTestTitle\(r\.name\)\)/, "no ready-to-route queue item");
  assert.match(notifications, /submissions\.filter\(\(r\) => !isObviousTestTitle\(r\.name\)\)/, "no review-and-route queue item");

  const board = read("src/components/bridge/channel-board.tsx");
  assert.match(board, /Routing blocked — test title/, "board disables listing for test titles");
});
