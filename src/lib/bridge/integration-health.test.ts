import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("integration health checks require a verified Super Admin AAL2 session", () => {
  const source = read("./integration-health.ts");
  assert.ok(source.includes(".middleware([authMiddleware])"));
  assert.ok(source.includes("assertNotDevUser(context.userId)"));
  assert.ok(source.includes('actor.internalRole !== "super_admin"'));
  assert.ok(source.includes("assertAal2BearerToken(context.bearerToken)"));
});

test("integration checks are read-only and do not send payments, mail or webhooks", () => {
  const source = read("./integration-health.ts");
  assert.ok(source.includes("select 1 as health_check"));
  assert.ok(source.includes("/auth/v1/health"));
  assert.ok(source.includes("CONFIGURED_ONLY"));
  for (const forbidden of ["sendMail(", ".send(", "signUpload(", "createPar(", "authorizeLoopPublication", "insert into", "update bridge_"]) {
    assert.ok(!source.includes(forbidden), `unexpected write or external side effect: ${forbidden}`);
  }
  assert.ok(source.includes("no webhook was invoked"));
});
