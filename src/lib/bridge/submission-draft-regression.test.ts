import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("film submission drafts persist in the server-side Bridge owner submission record", () => {
  const submissions = read("./submissions.ts");
  assert.match(submissions, /export const saveFilmSubmissionDraft/);
  assert.match(submissions, /insert into bridge_title_owner_submissions/);
  assert.match(submissions, /submission_status[\s\S]{0,80}'DRAFT'/);
  assert.match(submissions, /details = \$\{snapshot\}::jsonb/);
  assert.match(submissions, /export const getLatestFilmSubmissionDraft/);
  assert.match(submissions, /bridge_organization_memberships/);
});

test("draft read and update are scoped to the signed-in Creator or active Studio organization", () => {
  const submissions = read("./submissions.ts");
  assert.match(submissions, /s\.owner_user_id = \$\{actor\.userId\}/);
  assert.match(submissions, /s\.owner_organization_id = \$\{actor\.organizationId \?\? null\}::uuid/);
  assert.match(submissions, /m\.user_id = \$\{actor\.userId\} and m\.status = 'active'/);
  assert.match(submissions, /s\.submission_status = 'DRAFT'/);
  assert.match(submissions, /t\.status = 'DRAFT'/);
});

test("completed intake remains pending independent QC and Legal review and does not grant rights", () => {
  const submissions = read("./submissions.ts");
  assert.match(submissions, /insert into bridge_rights_grants[\s\S]{0,900}'DRAFT'/);
  assert.match(submissions, /insert into bridge_legal_cases[\s\S]{0,300}'PENDING'/);
  assert.match(submissions, /submission details saved; independent QC, Legal and Rights review pending/);
  assert.doesNotMatch(submissions, /status = 'APPROVED'/);
  assert.doesNotMatch(submissions, /authorizeLoopPublication|authorizeLoop/);
});

test("submission wizard resumes through Bridge APIs instead of browser-only storage", () => {
  const route = read("../../routes/submit-film.tsx");
  assert.match(route, /getLatestFilmSubmissionDraft/);
  assert.match(route, /saveFilmSubmissionDraft/);
  assert.doesNotMatch(route, /localStorage/);
  assert.match(route, /Saved to Bridge/);
});
