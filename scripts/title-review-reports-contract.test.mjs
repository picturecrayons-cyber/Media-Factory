import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../src/lib/bridge/title-review-reports.ts", import.meta.url), "utf8");

test("title review reports require a verified Super Admin session", () => {
  assert.match(source, /\.middleware\(\[authMiddleware\]\)/);
  assert.match(source, /requireVerifiedActor\(context\.userId, context\.aal\)/);
  assert.match(source, /canAccessDashboard\(actor\)/);
  assert.match(source, /assertNotDevUser\(context\.userId\)/);
  assert.doesNotMatch(source, /canAccessAdminWorkstations\(actor\)/);
});

test("report reads the canonical Testing evidence and publication tables", () => {
  for (const table of [
    "bridge_titles", "bridge_qc_cases", "bridge_legal_cases", "bridge_rights_grants",
    "bridge_title_document_links", "bridge_creator_documents", "bridge_legal_evidence_documents",
    "bridge_legal_review_events", "bridge_destination_packages", "bridge_loop_publications",
  ]) assert.ok(source.includes(table), `missing source table: ${table}`);
});

test("QC PASS requires a PASSED case and a verified QC Reviewer identity", () => {
  assert.match(source, /status === "PASSED" && reviewerValid/);
  assert.match(source, /item\.reviewer_role === "qc_reviewer"/);
});

test("Legal PASS requires an approved case, legal reviewer event and verified evidence", () => {
  assert.match(source, /normalized\(item\.status\) === "APPROVED"/);
  assert.match(source, /latestEvent\?\.reviewer_role === "legal_reviewer"/);
  assert.match(source, /allDocsVerified/);
  assert.match(source, /checksum_sha256/);
});

test("Rights PASS requires active current worldwide TVOD rights and grant-linked legal evidence", () => {
  for (const required of ["currentWindow", "worldwide", "tvod", "legalApproved", "verifiedGrantDocs"]) {
    assert.ok(source.includes(required), `missing rights check: ${required}`);
  }
  assert.match(source, /normalized\(item\.status\) === "ACTIVE"/);
});

test("package and publication queries use Testing schema columns", () => {
  assert.match(source, /readiness_state, authorized_by, authorized_at/);
  assert.match(source, /authorization_status, territories, languages, exploitation_models/);
  assert.doesNotMatch(source, /commercial_model|distributor_exclusivity|revenue_share_percent/);
});

test("Legal evidence report never returns raw object storage keys", () => {
  assert.match(source, /select id, title_id, submitted_by, document_type, file_name, status, confirmed_by, verified_at, created_at, rights_grant_id, checksum_sha256/);
  assert.doesNotMatch(source, /select[^`]*object_key[^`]*from bridge_legal_evidence_documents/s);
});

test("report endpoint is read-only and cannot authorize Loop publication", () => {
  assert.doesNotMatch(source, /\b(insert into|update\s+bridge_|delete from)\b/i);
  assert.match(source, /publicationAuthorized: Boolean/);
  assert.match(source, /independent Bridge publication workflow remains authoritative/);
});


test("Creator and Studio title workspace exposes guided metadata and upload submission", async () => {
  const workspace = await readFile(new URL("../src/routes/title.$id.tsx", import.meta.url), "utf8");
  assert.match(workspace, /SubmissionWorkspace/);
  assert.match(workspace, /Save metadata/);
  assert.match(workspace, /Open Files \/ Uploads/);
  assert.match(workspace, /Legal & Ownership documents/);
  assert.match(workspace, /Required files/);
});

test("Super Admin reports include metadata completeness and asset presence without storage keys", () => {
  assert.match(source, /metadataComplete/);
  assert.match(source, /submissionMissing/);
  assert.match(source, /bridge_assets/);
  assert.doesNotMatch(source, /select[^\x60]*s3_key[^\x60]*from bridge_assets/s);
});

test("Marketplace buyer visibility and delivery workstation are Super Admin-only", async () => {
  const rbac = await readFile(new URL("../src/lib/bridge/rbac.ts", import.meta.url), "utf8");
  const adminBlock = rbac.match(/admin:\s*\[([\s\S]*?)\],\s*super_admin:/)?.[1] ?? "";
  assert.doesNotMatch(adminBlock, /"title\.license"|"title\.deliver"/);
  assert.match(adminBlock, /"title\.license_draft"/);
  const adminUi = await readFile(new URL("../src/routes/admin/workstations.tsx", import.meta.url), "utf8");
  assert.match(adminUi, /!\["Review Reports", "Buyers", "Deliveries"\]\.includes\(tab\)/);
});
