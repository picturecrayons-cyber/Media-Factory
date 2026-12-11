import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const admin = readFileSync(new URL("../src/routes/admin.tsx", import.meta.url), "utf8");
const catalogRoute = readFileSync(new URL("../src/routes/api/loop/catalog.ts", import.meta.url), "utf8");

test("Founder Centre preflights every canonical production title returned by Bridge", () => {
  assert.match(admin, /const PRODUCTION_TITLE_IDS = new Set\(\[/);
  assert.match(admin, /const titles = \(titlesQ\.data\?\.titles \?\? \[\]\)\.filter\(\(title\) => PRODUCTION_TITLE_IDS\.has\(title\.id\)\);/);
  assert.match(admin, /titles\.map\(\(title\) => \{/);
  assert.match(admin, /runLoopPublicationPreflight\(\{ data: \{ bridgeTitleId: titleId \} \}\)/);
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
  const projectionStart = catalogRoute.indexOf(".map((row) => {");
  const projectionEnd = catalogRoute.indexOf("\n            });", projectionStart);
  assert.ok(projectionStart >= 0 && projectionEnd > projectionStart, "public title projection must be explicit");
  const projection = catalogRoute.slice(projectionStart, projectionEnd);
  assert.match(projection, /id: row\.id/);
  assert.match(projection, /title: row\.title/);
  assert.match(projection, /poster_available: true/);
  assert.doesNotMatch(projection, /bridge_rights_grants|legal_cases|master_key|poster_key|s3_key|object_key|checksum_sha256|storage_bucket/);
});
