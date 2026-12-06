import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("integration health checks require a verified Super Admin AAL2 session", () => {
  const source = read("./integration-health.ts");
  assert.match(source, /\\.middleware\\(\\[authMiddleware\\]\\)/);
  assert.match(source, /assertNotDevUser\\(context\\.userId\\)/);
  assert.match(source, /actor\\.internalRole !== "super_admin"/);
  assert.match(source, /assertAal2BearerToken\\(context\\.bearerToken\\)/);
});

test("integration checks are read-only and do not send payments, mail or webhooks", () => {
  const source = read("./integration-health.ts");
  assert.match(source, /select 1 as health_check/);
  assert.match(source, /auth\\/v1\\/health/);
  assert.match(source, /CONFIGURED_ONLY/);
  assert.doesNotMatch(source, /sendMail\\(|\\.send\\(|signUpload\\(|createPar\\(|authorizeLoopPublication|insert into|update\\s+bridge_/i);
  assert.match(source, /no webhook was invoked/);
});
