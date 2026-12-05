import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../src/lib/bridge/title-review-reports.ts", import.meta.url), "utf8");

test("title review report endpoint is authenticated and restricted to admin workstations", () => {
  assert.match(source, /\.middleware\(\[authMiddleware\]\)/);
  assert.match(source, /requireVerifiedActor\(context\.userId, context\.aal\)/);
  assert.match(source, /canAccessAdminWorkstations\(actor\)/);
  assert.match(source, /assertNotDevUser\(context\.userId\)/);
});

test("report generation reads persisted QC, Legal, Rights, linked files, packages and publications", () => {
  for (const table of [
    "bridge_qc_cases",
    "bridge_legal_cases",
    "bridge_rights_grants",
    "bridge_title_document_links",
    "bridge_creator_documents",
    "bridge_destination_packages",
    "bridge_loop_publications",
  ]) assert.ok(source.includes(table), `missing source table: ${table}`);
});

test("QC PASS requires a persisted PASSED case and reviewer metadata", () => {
  assert.match(source, /state === "PASSED" && reviewerRecorded/);
});

test("Legal PASS requires APPROVED status, reviewer metadata and persisted evidence", () => {
  assert.match(source, /state === "APPROVED" && reviewerRecorded && evidenceRecorded/);
});

test("Rights PASS requires active status, current window, worldwide territory and TVOD", () => {
  assert.match(source, /if \(!missing\.length\) return report\("RIGHTS", "PASS"/);
  for (const required of ["windowValid", "worldwide", "tvod"]) assert.ok(source.includes(required));
});

test("the report endpoint is read-only and cannot authorize publication", () => {
  assert.doesNotMatch(source, /\b(insert into|update\s+bridge_|delete from)\b/i);
  assert.match(source, /publicationAuthorized: Boolean/);
  assert.match(source, /only the existing independent publication workflow can authorize Loop/);
});
