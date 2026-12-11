import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const admin = readFileSync(new URL("../src/routes/admin.tsx", import.meta.url), "utf8");
const catalogRoute = readFileSync(new URL("../src/routes/api/loop/catalog.ts", import.meta.url), "utf8");

test("Founder Centre preflights every canonical production title returned by Bridge", () => {
  assert.match(admin, /const releaseTitles = titles;/);
  assert.match(admin, /status = runningId === title\.id \? "RUNNING" : result\?\.status \?\? "NOT RUN"/);
});

test("read-only preflight cannot authorize or publish a Loop title", () => {
  assert.doesNotMatch(admin, /authorizeLoopPublication|Authorize Loop/);
  assert.match(admin, /Read-only checks/);
  assert.match(admin, /Publication still requires its separate authorized workflow/);
});

test("Super Admin dashboard does not expose Studio ingest as a primary action", () => {
  assert.doesNotMatch(admin, /cms\?tab=ingest|Direct Ingest|Upload masters/);
  assert.match(admin, /Studio ingest and uploads remain in the Studio workspace/);
});

test("Bridge Loop catalogue endpoint exposes only the approved public projection", () => {
  assert.match(catalogRoute, /public\.public_loop_catalog\(\)/);
  assert.match(catalogRoute, /source: "crayons-bridge"/);
  assert.doesNotMatch(catalogRoute, /bridge_rights_grants|legal_cases|master_key|s3_key|object_key/);
});
