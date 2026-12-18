import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("commercial and publication policy is not imported by browser components", () => {
  const workflow = read("src/lib/bridge/workflow.ts");
  const desk = read("src/components/bridge/workflow-desk.tsx");
  const titleRoute = read("src/routes/title.$id.tsx");
  assert.match(workflow, /createServerOnlyFn\(\(\) => import\("\.\/workflow-policy\.server"\)\)/);
  assert.doesNotMatch(desk, /workflow-policy/);
  assert.doesNotMatch(titleRoute, /workflow-policy/);
  assert.equal(existsSync(new URL("../src/lib/bridge/workflow-policy.ts", import.meta.url)), false);
});

test("secret environment access is guarded by a server-only function", () => {
  const env = read("src/lib/bridge/env.ts");
  assert.match(env, /createServerOnlyFn/);
  assert.doesNotMatch(env, /(?:VITE|NEXT_PUBLIC)_(?:OCI_PRIVATE_KEY|AWS_SECRET_ACCESS_KEY|RAZORPAY_KEY_SECRET|SUPABASE_SERVICE_ROLE_KEY)/);
});

test("production Vite build explicitly disables source maps", () => {
  const vite = read("vite.config.ts");
  assert.match(vite, /sourcemap:\s*false/);
});

test("asset and title client DTOs do not return raw object keys", () => {
  const assets = read("src/lib/bridge/assets.ts");
  const listStart = assets.indexOf("export const listTitleAssets");
  const listEnd = assets.indexOf("export const listProductionAssets", listStart);
  assert.ok(listStart >= 0 && listEnd > listStart);
  assert.doesNotMatch(assets.slice(listStart, listEnd), /s3_key|key:\s*buyer/);
  const downloadStart = assets.indexOf("export const requestAssetDownload");
  const downloadEnd = assets.indexOf("export const listTitleAssets", downloadStart);
  assert.ok(downloadStart >= 0 && downloadEnd > downloadStart);
  assert.doesNotMatch(assets.slice(downloadStart, downloadEnd), /return signed/);
  const titles = read("src/lib/bridge/titles.ts");
  assert.match(titles, /posterKey:\s*null/);
  assert.match(titles, /masterKey:\s*null/);
});

test("public catalog API reads only the safe publication view", () => {
  const api = read("src/routes/api/public/titles.ts");
  assert.match(api, /public\.public_bridge_titles_view/);
  assert.doesNotMatch(api, /from public\.bridge_titles\b|from public\.bridge_assets\b/);
  assert.match(api, /status:\s*404/);
  const migration = read("supabase/migrations/20261216101800_bridge_public_catalog_security_boundary.sql");
  for (const condition of [
    "p.platform = 'bridge'",
    "p.status = 'PUBLISHED'",
    "p.is_published = true",
    "t.record_classification = 'PRODUCTION'",
    "t.is_internal_test = false",
    "t.archived_at is null",
    "t.merged_into_title_id is null",
  ]) assert.ok(migration.includes(condition), "missing public view filter: " + condition);
  assert.match(migration, /grant select on table public\.public_bridge_titles_view to anon, authenticated/i);
  assert.doesNotMatch(migration, /grant select on table public\.bridge_titles to anon/i);
});
