import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ONBOARDING_EMAIL_CONFLICT_MESSAGE,
  ONBOARDING_GENERIC_ERROR_MESSAGE,
  isBridgeProfileEmailConflict,
  publicOnboardingError,
} from "./onboarding-errors.ts";

test("sanitizes database errors while preserving approved onboarding messages", () => {
  const dbError = Object.assign(new Error("duplicate key"), {
    code: "23505",
    constraint: "bridge_profiles_email_idx",
  });
  assert.equal(isBridgeProfileEmailConflict(dbError), true);
  assert.equal(publicOnboardingError(dbError), ONBOARDING_GENERIC_ERROR_MESSAGE);
  assert.equal(publicOnboardingError(new Error(ONBOARDING_EMAIL_CONFLICT_MESSAGE)), ONBOARDING_EMAIL_CONFLICT_MESSAGE);
});

test("identity links fail closed and never reassign an auth identity", () => {
  const src = readFileSync(new URL("./profiles.ts", import.meta.url), "utf8");
  assert.match(src, /on conflict \(auth_user_id\) do nothing/);
  assert.doesNotMatch(src, /on conflict \(auth_user_id\) do update set/);
  assert.match(src, /links\[0\]\?\.bridge_user_id !== bridgeUserId/);
});

test("profile, identity link and invite consumption share one transaction", () => {
  const src = readFileSync(new URL("./profiles.ts", import.meta.url), "utf8");
  const txStart = src.indexOf("sql.transaction(async (tx)");
  const profileInsert = src.indexOf("insert into bridge_profiles", txStart);
  const link = src.indexOf("persistSupabaseIdentityLink(tx", txStart);
  const inviteConsume = src.indexOf("update bridge_invites", txStart);
  const txEnd = src.indexOf("return roleForTransaction;", txStart);
  assert.ok(
    txStart >= 0 &&
      profileInsert > txStart &&
      link > txStart &&
      inviteConsume > txStart &&
      txEnd > txStart,
  );
  assert.match(src, /await tx</);
  assert.match(src, /persistSupabaseIdentityLink\(tx/);
});

test("same-email foreign identity fails before profile mutation", () => {
  const src = readFileSync(new URL("./profiles.ts", import.meta.url), "utf8");
  const txStart = src.indexOf("sql.transaction(async (tx)");
  const lookup = src.indexOf("select user_id from bridge_profiles where lower(email)", txStart);
  const insert = src.indexOf("insert into bridge_profiles", txStart);
  assert.ok(lookup > txStart && insert > lookup);
  assert.match(src, /emailOwner\[0\]\?\.user_id && emailOwner\[0\]\.user_id !== context\.userId/);
});

test("client blocks duplicate submit and never renders arbitrary server errors", () => {
  const src = readFileSync(new URL("../../routes/onboarding.tsx", import.meta.url), "utf8");
  assert.match(src, /if \(submitInFlight\.current\) return/);
  assert.match(src, /setError\(publicOnboardingError\(err\)\)/);
  assert.doesNotMatch(src, /err instanceof Error \? err\.message/);
});

test("shared SQL surface exposes real transaction boundaries for both backends", () => {
  const src = readFileSync(new URL("../db.ts", import.meta.url), "utf8");
  assert.match(src, /transaction<T>\(fn: \(tx: Sql\) => Promise<T>\): Promise<T>/);
  assert.match(src, /await client\.query\("BEGIN"\)/);
  assert.match(src, /await client\.query\("COMMIT"\)/);
  assert.match(src, /await client\.query\("ROLLBACK"\)/);
  assert.match(src, /pg\.transaction\(async \(pgtx\)/);
});


test("every public account type receives a generated organization and owner membership", () => {
  const src = readFileSync(new URL("./profiles.ts", import.meta.url), "utf8");
  assert.match(src, /if \(!internalRole\)/);
  assert.match(src, /const organizationType = data\.accountType === "independent_creator" \? "creator" : data\.accountType/);
  assert.match(src, /organizationType === "creator" \? data\.displayName\.trim\(\) : \(org \?\? ""\)\.trim\(\)/);
  assert.match(src, /organization_type, status/);
  assert.match(src, /bridge_organization_memberships/);
  assert.match(src, /set organization_id = [\\s\\S]*?where user_id = [\\s\\S]*?and organization_id is null/);
  assert.match(src, /if \(data\.accountType === "investor"\)/);
});

test("Buyer onboarding collects a separate organization name", () => {
  const src = readFileSync(new URL("../../routes/onboarding.tsx", import.meta.url), "utf8");
  assert.match(src, /accountType !== "independent_creator"/);
  assert.match(src, /Buyer organization name/);
  assert.match(src, /organizationName: accountType !== "independent_creator"/);
});

test("public organization type is constrained and legacy Studio organizations remain classified", () => {
  const migration = readFileSync(new URL("../../../supabase/migrations/20261204080000_public_account_organizations.sql", import.meta.url), "utf8");
  assert.match(migration, /organization_type text not null default 'studio'/);
  assert.match(migration, /'creator', 'studio', 'buyer', 'internal'/);
});
