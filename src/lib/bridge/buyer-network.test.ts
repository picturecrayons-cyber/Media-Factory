import test from "node:test";
import assert from "node:assert/strict";

test("Buyer Network requires an evidence reference to verify a prospect", async () => {
  const source = await (await import("node:fs/promises")).readFile(
    new URL("./buyer-network.ts", import.meta.url), "utf8",
  );
  assert.match(source, /verificationStatus === "VERIFIED" && !data\.verificationEvidenceUrl/);
  assert.match(source, /verification_evidence_url/);
  assert.match(source, /verified_by_user_id/);
  assert.match(source, /changedFields/);
  assert.match(source, /canAccessAdminWorkstations/);
  assert.match(source, /requireVerifiedActor/);
  assert.doesNotMatch(source, /bridge_buyer_title_access/);
  assert.doesNotMatch(source, /insert into bridge_deals/i);
  assert.doesNotMatch(source, /bridge_invites/);
});
