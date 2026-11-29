import assert from "node:assert/strict";
import test from "node:test";
import { dashboardQueryKey, withDashboardTimeout } from "./dashboard-query.ts";

test("title cache keys are isolated by user and Studio organization", () => {
  assert.notDeepEqual(dashboardQueryKey("titles", "creator-a", null), dashboardQueryKey("titles", "creator-b", null));
  assert.notDeepEqual(dashboardQueryKey("titles", "studio-user", "org-a"), dashboardQueryKey("titles", "studio-user", "org-b"));
  assert.deepEqual(dashboardQueryKey("titles", "creator-a", null), ["bridge-titles", "creator-a", null]);
});

test("story concept cache keys are isolated by user and organization", () => {
  assert.notDeepEqual(dashboardQueryKey("story-concepts", "creator-a", null), dashboardQueryKey("story-concepts", "creator-b", null));
  assert.notDeepEqual(dashboardQueryKey("story-concepts", "studio-user", "org-a"), dashboardQueryKey("story-concepts", "studio-user", "org-b"));
});

test("dashboard query timeout rejects instead of leaving a section pending", async () => {
  await assert.rejects(
    withDashboardTimeout(() => new Promise(() => undefined), "Title records", 5),
    /Title records timed out after 5ms/,
  );
});

test("dashboard query timeout clears its timer after successful completion", async () => {
  assert.equal(await withDashboardTimeout(async () => "ok", "Title records", 50), "ok");
});
