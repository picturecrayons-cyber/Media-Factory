import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("integration health checks require a verified Super Admin AAL2 session", () => {
  const source = read("./integration-health-checks.ts");
  assert.ok(source.includes(".middleware([authMiddleware])"));
  assert.ok(source.includes('actor.internalRole !== "super_admin"'));
  assert.ok(source.includes("assertAal2BearerToken(context.bearerToken)"));
});

test("integration checks are read-only and avoid customer payment, email and storage actions", () => {
  const source = read("./integration-health-checks.ts");
  assert.ok(source.includes("select 1 as health_check"));
  assert.ok(source.includes("/auth/v1/health"));
  assert.ok(source.includes("CONFIGURED_ONLY"));
  assert.ok(source.includes("api.razorpay.com/v1/payments?count=1"));
  assert.ok(source.includes("verifyBucketAccess"));
  assert.ok(source.includes("transporter.verify()"));
  assert.ok(source.includes("bridgeEnv.supabaseAnon()"));
  assert.ok(!source.includes("bridgeEnv.supabaseService()"));
  for (const forbidden of ["sendMail(", ".send(", "signUpload(", "createPayment(", "insert into", "update bridge_", "api.razorpay.com"]) {
    assert.ok(!source.includes(forbidden), `unexpected write or external side effect: ${forbidden}`);
  }
});
