import test from "node:test";
import assert from "node:assert/strict";

test("Buyer Network server input uses finite state vocabularies", async () => {
  const source = await (await import("node:fs/promises")).readFile(
    new URL("./buyer-network.ts", import.meta.url), "utf8",
  );
  assert.match(source, /UNVERIFIED.*RESEARCHING.*VERIFIED.*REJECTED/);
  assert.match(source, /IMPORTED.*CONTACTED.*APPLIED.*ACTIVE/);
  assert.match(source, /canAccessAdminWorkstations/);
  assert.match(source, /requireVerifiedActor/);
  assert.match(source, /buyer_prospect\.status_updated/);
  assert.doesNotMatch(source, /bridge_buyer_title_access/);
  assert.doesNotMatch(source, /insert into bridge_deals/i);
  assert.doesNotMatch(source, /bridge_invites/);
});
