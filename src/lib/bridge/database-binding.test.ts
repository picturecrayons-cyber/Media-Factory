import assert from "node:assert/strict";
import test from "node:test";
import { resolveBridgeDatabaseUrl } from "./database-binding.ts";

const projectRef = "jbymleftneggcgutlcqu";
const testingApi = `https://${projectRef}.supabase.co`;
const directUrl = `postgresql://postgres:example@db.${projectRef}.supabase.co:5432/postgres`;
const poolerUrl = `postgresql://postgres.${projectRef}:example@aws-0-ap-south-1.pooler.supabase.com:6543/postgres`;

test("Preview refuses an unset database target instead of falling through to a configured database", () => {
  assert.throws(
    () => resolveBridgeDatabaseUrl({ VERCEL_ENV: "preview", DATABASE_URL: directUrl, SUPABASE_URL: testingApi }),
    /BRIDGE_DATABASE_TARGET must explicitly equal testing/,
  );
});

test("Preview refuses any target other than the explicitly approved testing target", () => {
  assert.throws(
    () => resolveBridgeDatabaseUrl({
      VERCEL_ENV: "preview",
      BRIDGE_DATABASE_TARGET: "production",
      DATABASE_URL: directUrl,
      SUPABASE_URL: testingApi,
    }),
    /Production database fallback is forbidden/,
  );
});

test("TESTING Preview requires a database URL and a project URL", () => {
  assert.throws(
    () => resolveBridgeDatabaseUrl({ VERCEL_ENV: "preview", BRIDGE_DATABASE_TARGET: "testing", SUPABASE_URL: testingApi }),
    /DATABASE_URL or POSTGRES_URL/,
  );
  assert.throws(
    () => resolveBridgeDatabaseUrl({ VERCEL_ENV: "preview", BRIDGE_DATABASE_TARGET: "testing", DATABASE_URL: directUrl }),
    /valid TESTING Supabase URL/,
  );
});

test("TESTING Preview accepts a direct database host matching the configured project", () => {
  assert.equal(
    resolveBridgeDatabaseUrl({
      VERCEL_ENV: "preview",
      BRIDGE_DATABASE_TARGET: "testing",
      DATABASE_URL: directUrl,
      SUPABASE_URL: testingApi,
    }),
    directUrl,
  );
});

test("TESTING Preview accepts a pooler username that identifies the configured project", () => {
  assert.equal(
    resolveBridgeDatabaseUrl({
      VERCEL_ENV: "preview",
      BRIDGE_DATABASE_TARGET: "testing",
      DATABASE_URL: poolerUrl,
      SUPABASE_URL: testingApi,
    }),
    poolerUrl,
  );
});

test("TESTING Preview rejects a database binding for a different Supabase project", () => {
  const otherProjectUrl = "postgresql://postgres:example@db.mlmgugivsyoxzdgwkbpu.supabase.co:5432/postgres";
  assert.throws(
    () => resolveBridgeDatabaseUrl({
      VERCEL_ENV: "preview",
      BRIDGE_DATABASE_TARGET: "testing",
      DATABASE_URL: otherProjectUrl,
      SUPABASE_URL: testingApi,
    }),
    /does not match the configured TESTING Supabase project/,
  );
});

test("Production and local environments retain their explicitly configured binding", () => {
  assert.equal(resolveBridgeDatabaseUrl({ VERCEL_ENV: "production", DATABASE_URL: directUrl }), directUrl);
  assert.equal(resolveBridgeDatabaseUrl({ DATABASE_URL: directUrl }), directUrl);
});
