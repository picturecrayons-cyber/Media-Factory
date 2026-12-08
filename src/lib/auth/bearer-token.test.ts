import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("server function auth awaits the current Supabase session token", () => {
  const client = readFileSync(new URL("./client.ts", import.meta.url), "utf8");
  const middleware = readFileSync(new URL("./middleware.ts", import.meta.url), "utf8");
  assert.match(client, /export async function getBearerToken/);
  assert.match(client, /await getSupabaseSession\(\)/);
  assert.match(middleware, /const bearerToken = await getBearerToken\(\)/);
  assert.doesNotMatch(middleware, /bearerToken: getBearerToken\(\)/);
});


test("Super Admin assurance rejects missing, malformed, and AAL1 tokens", async () => {
  const { assertAal2BearerToken } = await import("./assurance.ts");
  assert.throws(() => assertAal2BearerToken(undefined), /MFA_REQUIRED/);
  assert.throws(() => assertAal2BearerToken("not-a-jwt"), /MFA_REQUIRED/);
  const token = (aal: string) => `header.${Buffer.from(JSON.stringify({ aal })).toString("base64url")}.signature`;
  assert.throws(() => assertAal2BearerToken(token("aal1")), /MFA_REQUIRED/);
  assert.doesNotThrow(() => assertAal2BearerToken(token("aal2")));
});

test("all Bridge server-action actor resolution passes verified AAL", () => {
  const files = [
    "../bridge/dmca.ts", "../bridge/investor.ts", "../bridge/deliveries.ts",
    "../bridge/streamvista.ts", "../bridge/site-content.ts", "../bridge/assets.ts",
    "../bridge/studio-members.ts", "../bridge/commercial-admin.ts",
    "../bridge/story-concept-api.ts", "../bridge/workflow.ts", "../bridge/submissions.ts",
    "../bridge/multilingual-rights.ts", "../bridge/titles.ts", "../bridge/payments.ts",
    "../bridge/loop-publication.ts", "../bridge/profiles.ts",
    "../bridge/delivery-jobs.ts", "../bridge/duplicate-title-merge.ts",
    "../bridge/admin-workstations.ts", "../bridge/service-revenue.ts",
    "../bridge/dit-agent.ts", "../bridge/duplicate-reconciliation.ts", "../../routes/api/buyer/poster.ts",
  ];
  for (const path of files) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.doesNotMatch(source, /requireVerifiedActor\(context\.userId\)/, `${path} omitted context.aal`);
    assert.doesNotMatch(source, /requireVerifiedActor\(userId\)/, `${path} helper omitted AAL`);
    assert.doesNotMatch(source, /(?:actorFor|requireDitOperator)\(context\.userId\)/, `${path} wrapper omitted context.aal`);
    assert.doesNotMatch(source, /openUploadAsset\(context\.userId,\s*data\.assetId\)/, `${path} upload helper omitted context.aal`);
  }
});
