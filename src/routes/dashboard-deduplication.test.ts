import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("Super Admin has one canonical home route", () => {
  const dashboard = read("./dashboard.tsx");
  const app = read("./app.tsx");
  const shell = read("../components/bridge/shell.tsx");

  assert.match(dashboard, /Navigate to="\/admin" replace/);
  assert.match(app, /Navigate to="\/admin" replace/);
  assert.match(shell, /actor\.internalRole === "super_admin" \? "\/admin"/);
  assert.doesNotMatch(shell, /actor\.internalRole === "super_admin" \? "\/dashboard"/);
});

test("Production title scope is shared by Super Admin and CMS", () => {
  const scope = read("../lib/bridge/production-scope.ts");
  const admin = read("./admin.tsx");
  const cms = read("./cms.tsx");

  assert.match(scope, /export const PRODUCTION_TITLE_IDS: ReadonlySet<string>/);
  assert.equal((scope.match(/"[a-f0-9]{32}"/g) ?? []).length, 3);
  assert.match(admin, /PRODUCTION_TITLE_IDS\.has\(title\.id\)/);
  assert.match(cms, /PRODUCTION_TITLE_IDS\.has\(title\.id\)/);
  assert.match(scope, /"858f0ec5a11bc9acd2e9c20266541a3a"/);
  assert.doesNotMatch(scope, /"858f0ec5a11bc9acd2e9c20266541a3"/);
});

test("Super Admin release preflight cannot authorize or publish", () => {
  const admin = read("./admin.tsx");

  assert.match(admin, /Read-only · No publication changes/);
  assert.match(admin, /runLoopPublicationPreflight/);
  assert.doesNotMatch(admin, /authorizeLoopPublication/);
  assert.doesNotMatch(admin, /Authorize Loop/);
  assert.doesNotMatch(admin, /async function authorize\(/);
});

test("Creator and Studio share card rendering but retain separate route guards", () => {
  const card = read("../components/bridge/dashboard-card.tsx");
  const creator = read("./creator.tsx");
  const studio = read("./studio.tsx");

  assert.match(creator, /RequireBridge allow="creator"/);
  assert.match(studio, /RequireBridge allow="studio"/);
  assert.match(creator, /BridgeDashboardCard/);
  assert.match(studio, /BridgeDashboardCard/);
  assert.match(card, /aria-disabled="true"/);
});
