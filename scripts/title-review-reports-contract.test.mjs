import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../src/lib/bridge/title-review-reports.ts", import.meta.url), "utf8");

test("title review report endpoint is authenticated and restricted to admin workstations", () => {
  assert.match(source, /\.middleware\(\[authMiddleware\]\)/);
  assert.match(source, /requireVerifiedActor\(context\.userId, context\.aal\)/);
  assert.match(source, /canAccessDashboard\(actor\)/);
  assert.match(source, /assertNotDevUser\(context\.userId\)/);
});

test("report generation reads persisted QC, Legal, Rights, linked files, packages and publications", () => {
  for (const table of [
    "bridge_qc_cases",
    "bridge_legal_cases",
    "bridge_rights_grants",
    "bridge_title_document_links",
    "bridge_creator_documents",
    "bridge_legal_evidence_documents",
    "bridge_legal_review_events",
    "bridge_destination_packages",
    "bridge_loop_publications",
  ]) assert.ok(source.includes(table), `missing source table: ${table}`);
});

test("QC PASS requires a persisted PASSED case and reviewer metadata", () => {
  assert.match(source, /status === "PASSED" && reviewerValid/);\n  assert.match(source, /item.reviewer_role === "qc_reviewer"/);
});

test("Legal PASS requires APPROVED status, reviewer metadata and persisted evidence", () => {
  assert.match(source, /normalized\(item.status\) === "APPROVED"/);\n  assert.match(source, /latestEvent\?\.reviewer_role === "legal_reviewer"/);\n  assert.match(source, /allDocsVerified/);
});

test("Rights PASS requires active status, current window, worldwide territory and TVOD", () => {
  assert.match(source, /if \(!missing\.length\) return report\("RIGHTS", "PASS"/);
  for (const required of ["currentWindow", "worldwide", "tvod", "legalApproved", "verifiedGrantDocs"]) assert.ok(source.includes(required));
});

test("the report endpoint is read-only and cannot authorize publication", () => {
  assert.doesNotMatch(source, /\b(insert into|update\s+bridge_|delete from)\b/i);
  assert.match(source, /publicationAuthorized: Boolean/);
  assert.match(source, /independent Bridge publication workflow remains authoritative/);\n  assert.match(source, /canAccessDashboard\(actor\)/);
});
