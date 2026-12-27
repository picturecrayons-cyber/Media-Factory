import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { testTitleRoutingBlock } from "./test-title.ts";
import { channelEligibility, isHiddenFromChannelBoard, routingReadiness } from "./channel-listings-logic.ts";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const full = { status: "LICENSING_READY", synopsis: "s", language: "Malayalam", year: 2024, runtimeMinutes: 120, posterKey: "p", masterKey: "m" };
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
  assert.match(blocked.blockers.join("; "), /Test\/internal title/);
  assert.equal(routingReadiness({ ...full, name: "Pranayam 1947" }, gates).ready, true);
  assert.equal(channelEligibility({ ...full, name: "TEST Bridge ekdknkd" }, gates).eligible, false);
  assert.equal(isHiddenFromChannelBoard({ name: "TEST Bridge ekdknkd" }), true);
  assert.equal(isHiddenFromChannelBoard({ name: "Pranayam 1947" }), false);
});

test("every routing write path enforces the exclusion server-side", () => {
  const channels = read("src/lib/bridge/channel-listings.ts");
  assert.match(channels, /Not channel-eligible/, "buyer/investor listing blocked server-side");
  assert.match(channels, /channelEligibility\(/, "already-listed test titles hidden from private catalogue");
  assert.match(channels, /isHiddenFromChannelBoard/, "test rows hidden from routing desk");
  assert.match(channels, /g\.languages @> jsonb_build_array\(b\.language\)/, "channel rights must match the title language");
  assert.match(channels, /join bridge_rights_grants g on g\.id::text = lc\.evidence->0->>'grantId'/, "channel legal approval must reference a rights grant");

  const invites = read("src/lib/bridge/invite-mapping.ts");
  assert.match(invites, /assertTitlesMappable/, "audience/role-invite mapping eligibility guard");
  assert.match(invites, /assertLoopTitleInvitable/, "Loop viewer invite + resend eligibility guard");
  const inviteLogic = read("src/lib/bridge/invite-mapping-logic.ts");
  assert.match(inviteLogic, /isObviousTestTitle\(t\.name\)/, "mapping/invite eligibility excludes test titles");

  const loop = read("src/lib/bridge/loop-publication.ts");
  assert.match(loop, /testTitleRoutingBlock\(title\.name\)/, "Loop publish preflight blocked");
  assert.match(loop, /join bridge_rights_grants rg on rg\.id::text = lc\.evidence->0->>'grantId'/, "Loop legal approval must reference the matching active grant");
  assert.match(loop, /rg\.languages @> jsonb_build_array\(b\.language\)/, "Loop legal approval must match the title language");

  const notifications = read("src/lib/bridge/notifications.ts");
  assert.match(notifications, /g\.languages @> jsonb_build_array\(b\.language\)/, "ready-to-route notifications must match the title language");
  assert.match(notifications, /readyToRoute\.filter\(\(r\) => !isObviousTestTitle\(r\.name\)\)/, "no ready-to-route queue item");
  assert.match(notifications, /submissions\.filter\(\(r\) => !isObviousTestTitle\(r\.name\)\)/, "no review-and-route queue item");

  const board = read("src/components/bridge/channel-board.tsx");
  assert.match(board, /Not eligible yet/, "board disables listing for ineligible/test titles");
});
