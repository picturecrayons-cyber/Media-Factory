import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("integration health checks require a verified Super Admin AAL2 session", () => {
  const source = read("./integration-health.server.ts");
  assert.match(source, /\.middleware\(\[authMiddleware\]\)/);
  assert.match(source, /actor\.internalRole !== "super_admin"/);
  assert.match(source, /assertAal2BearerToken\(context\.bearerToken \?\? undefined\)/);
});

test("integration checks are read-only and never send mail, payments, uploads or publications", () => {
  const source = read("./integration-health.server.ts");
  assert.match(source, /select 1 as ok/);
  assert.match(source, /api\.razorpay\.com\/v1\/payments\?count=1/);
  assert.match(source, /transporter\.verify\(\)/);
  assert.match(source, /verifyBucketAccess/);
  assert.doesNotMatch(source, /sendMail\(|\.send\(|signUpload\(|createPar\(|authorizeLoopPublication|insert into|update\s+bridge_/i);
  assert.match(source, /Inbound webhook secret presence only/);
});
