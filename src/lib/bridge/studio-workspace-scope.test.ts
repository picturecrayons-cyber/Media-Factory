import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const titles = readFileSync(new URL("./titles.ts", import.meta.url), "utf8");
const concepts = readFileSync(new URL("./story-concept-api.ts", import.meta.url), "utf8");

test("Studio finished-film listing is limited to the active Studio organization", () => {
  const start = titles.indexOf("export const listStudioFinishedFilms");
  const end = titles.indexOf("export const getTitle", start);
  assert.notEqual(start, -1, "listStudioFinishedFilms must exist");
  assert.notEqual(end, -1, "getTitle must follow listStudioFinishedFilms");
  const handler = titles.slice(start, end);
  assert.match(handler, /actor\.accountType !== "studio"/);
  assert.match(handler, /actor\.organizationId/);
  assert.match(handler, /owner_account_type = 'studio'/);
  assert.match(handler, /submission_type = 'finished_film'/);
  assert.match(handler, /bridge_organization_memberships/);
  assert.match(handler, /membership\.status = 'active'/);
  assert.doesNotMatch(handler, /listOwned\(sql, actor\.userId/);
});

test("Studio story-concept listing cannot include a user's separate Creator-owned titles", () => {
  const start = concepts.indexOf("export const listMyStoryConcepts");
  const end = concepts.indexOf("export const listPendingStoryConcepts", start);
  assert.notEqual(start, -1, "listMyStoryConcepts must exist");
  assert.notEqual(end, -1, "listPendingStoryConcepts must follow listMyStoryConcepts");
  const handler = concepts.slice(start, end);
  assert.match(handler, /actor\.accountType !== "studio"/);
  assert.match(handler, /owner_account_type = 'studio'/);
  assert.match(handler, /submission_type = 'story_concept'/);
  assert.match(handler, /bridge_organization_memberships/);
  assert.match(handler, /membership\.status = 'active'/);
  assert.doesNotMatch(handler, /where t\.owner_user_id = \$\{actor\.userId\}/);
});
