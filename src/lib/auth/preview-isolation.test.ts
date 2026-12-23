import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("browser Supabase client and server token verifier use the same canonical project URL aliases", () => {
  const browser = read("../supabase.ts");
  const verifier = read("./verify.server.ts");
  const binding = read("../bridge/database-binding.ts");

  assert.match(browser, /resolveCanonicalSupabaseUrl\([\s\S]*VITE_SUPABASE_URL[\s\S]*NEXT_PUBLIC_SUPABASE_URL/);
  assert.match(verifier, /resolveCanonicalSupabaseUrl\([\s\S]*VITE_SUPABASE_URL[\s\S]*NEXT_PUBLIC_SUPABASE_URL/);
  assert.match(binding, /configuredRefs\.some\(\(ref\) => ref === null\)/);
  assert.match(binding, /distinctRefs\.length > 1/);
  assert.doesNotMatch(verifier, /mlmgugivsyoxzdgwkbpu/);
  assert.doesNotMatch(browser, /mlmgugivsyoxzdgwkbpu/);
});

test("server bearer verification sends token only to the configured Supabase Auth user endpoint", () => {
  const verifier = read("./verify.server.ts");
  assert.match(verifier, /headers\.set\("apikey", supabasePublishableKey\)/);
  assert.match(verifier, /headers\.set\("Authorization", `Bearer \$\{bearerToken\}`\)/);
  assert.match(verifier, /fetch\(`\$\{supabaseUrl\}\/auth\/v1\/user`, \{ headers \}\)/);
  assert.match(verifier, /response\.status === 401 \|\| response\.status === 403/);
});

test("Preview SQL binding cannot bypass the explicit Testing target or project reference check", () => {
  const binding = read("../bridge/database-binding.ts");
  assert.match(binding, /VERCEL_ENV === "preview" && env\.BRIDGE_DATABASE_TARGET !== "staging"/);
  assert.match(binding, /DATABASE_URL or POSTGRES_URL/);
  assert.match(binding, /identify different projects/);
  assert.match(binding, /does not match the configured STAGING Supabase project/);
  assert.match(binding, /SUPABASE_DATABASE_URL/);
});

test("compatibility auth endpoint does not expose a fixed project URL or create an alternate session authority", () => {
  const route = read("../../routes/api/auth/$.ts");
  assert.match(route, /resolveCanonicalSupabaseUrl/);
  assert.match(route, /Cache-Control.*no-store, private/);
  assert.match(route, /Use the Supabase Auth client/);
  assert.doesNotMatch(route, /mlmgugivsyoxzdgwkbpu/);
});
