import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const functionSource = readFileSync(
  new URL("../supabase/functions/dit-storage-verify/index.ts", import.meta.url),
  "utf8",
);
const config = readFileSync(new URL("../supabase/config.toml", import.meta.url), "utf8");

test("DIT OCI verifier requires platform JWT verification", () => {
  assert.match(config, /\[functions\.dit-storage-verify\]\s*verify_jwt\s*=\s*true/);
});

test("DIT OCI verifier authenticates user and enforces active Studio DIT membership", () => {
  assert.match(functionSource, /auth\.getUser\(match\[1\]\)/);
  assert.match(functionSource, /profile\.account_type !== "studio"/);
  assert.match(functionSource, /profile\.email_verified !== true/);
  assert.match(functionSource, /\.eq\("status", "active"\)/);
  assert.match(functionSource, /\["owner", "admin", "producer", "dit"\]/);
  assert.match(functionSource, /bridge_loop_identity_links/);
});

test("DIT OCI verifier reads manifest and Primary/Recovery references only", () => {
  assert.match(functionSource, /bridge_dit_ingest_sessions/);
  assert.match(functionSource, /bridge_dit_ingest_files/);
  assert.match(functionSource, /bridge_dit_storage_objects/);
  assert.match(functionSource, /copyType: "PRIMARY" \| "RECOVERY"/);
  assert.match(functionSource, /verifyOciObject\(cfg, namespace, expectedBucket/);
  assert.match(functionSource, /createHash\("sha256"\)/);
  assert.match(functionSource, /method: "GET" \| "HEAD"/);
});

test("DIT OCI verifier contains no database or OCI mutation calls", () => {
  assert.doesNotMatch(functionSource, /\.from\([^)]*\)\s*\.(insert|update|upsert|delete)\s*\(/i);
  assert.doesNotMatch(functionSource, /method:\s*"(POST|PUT|DELETE)"/i);
  assert.doesNotMatch(functionSource, /createPar|signUpload|sealVerifiedObject|deleteObject/i);
});

test("missing DIT session or manifest fails closed without creating evidence", () => {
  assert.match(functionSource, /No DIT ingest session exists/);
  assert.match(functionSource, /no registered source manifest files/);
  assert.match(functionSource, /status: "BLOCKED"/);
});
