import assert from "node:assert/strict";
import test from "node:test";
import {
  workspaceConceptsQueryKey,
  workspaceTitlesQueryKey,
  withQueryTimeout,
} from "./creator-query-policy.ts";

const creator = { userId: "user-a", accountType: "independent_creator", organizationId: null };

test("title and concept query keys are stable for the same actor", () => {
  assert.deepEqual(workspaceTitlesQueryKey(creator), [
    "bridge-titles", "user-a", "independent_creator", null,
  ]);
  assert.deepEqual(workspaceConceptsQueryKey(creator), [
    "my-story-concepts", "user-a", "independent_creator", null,
  ]);
});

test("workspace query keys isolate users, account types and organizations", () => {
  const first = workspaceTitlesQueryKey(creator);
  assert.notDeepEqual(first, workspaceTitlesQueryKey({ ...creator, userId: "user-b" }));
  assert.notDeepEqual(first, workspaceTitlesQueryKey({ ...creator, accountType: "studio" }));
  assert.notDeepEqual(first, workspaceTitlesQueryKey({ ...creator, organizationId: "org-a" }));
  assert.notDeepEqual(
    workspaceConceptsQueryKey(creator),
    workspaceConceptsQueryKey({ ...creator, userId: "user-b" }),
  );
});

test("query timeout resolves normally before its deadline", async () => {
  assert.equal(await withQueryTimeout(Promise.resolve("ok"), "Titles", 100), "ok");
});

test("query timeout rejects a stalled section with a retryable error", async () => {
  await assert.rejects(
    withQueryTimeout(new Promise(() => undefined), "Titles", 5),
    /Titles request timed out after 5ms/,
  );
});
