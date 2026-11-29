import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Studio workspace page structure", () => {
  it("keeps the overview compact and links to the dedicated Studio modules", () => {
    const studio = read("../../routes/studio.tsx");
    for (const route of ["/studio/films", "/studio/stories", "/studio/qc-rights", "/studio/dit", "/deliveries", "/account"]) {
      assert.ok(studio.includes(route), `missing Studio module route: ${route}`);
    }
    assert.ok(!studio.includes("DitAgentDesk"));
    assert.ok(!studio.includes("MyStoryConcepts"));
    assert.ok(!studio.includes("Coming soon"));
  });

  it("keeps Studio navigation role-specific", () => {
    const shell = read("../../components/bridge/shell.tsx");
    assert.ok(shell.includes('{ to: "/studio/films", label: "Films" }'));
    assert.ok(shell.includes('{ to: "/studio/stories", label: "Stories" }'));
    assert.ok(shell.includes('{ to: "/studio/qc-rights", label: "QC & Rights" }'));
    assert.ok(shell.includes('{ to: "/studio/dit", label: "DIT" }'));
    assert.ok(shell.includes('return [...accountNavigation[actor.accountType], { to: "/account", label: "Account" }]'));
  });

  it("gates every dedicated Studio page with the existing server-backed Studio route gate", () => {
    for (const path of [
      "../../routes/studio.films.tsx",
      "../../routes/studio.stories.tsx",
      "../../routes/studio.qc-rights.tsx",
      "../../routes/studio.dit.tsx",
      "../../routes/studio.films.$id.tsx",
    ]) {
      assert.match(read(path), /<RequireBridge allow="studio">/);
    }
  });

  it("scopes Story / Concept query cache by signed-in user and organization", () => {
    const stories = read("../../components/bridge/my-story-concepts.tsx");
    assert.match(stories, /queryKey: \["my-story-concepts", actor\.userId, actor\.organizationId \?\? null\]/);
  });

  it("routes the Studio film URL to the canonical Bridge title workspace", () => {
    const alias = read("../../routes/studio.films.$id.tsx");
    assert.match(alias, /navigate\(\{ to: "\/title\/\$id", params: \{ id \}, replace: true \}\)/);
  });

  it("keeps QC and Rights page informational rather than adding Studio approval actions", () => {
    const review = read("../../routes/studio.qc-rights.tsx");
    assert.ok(review.includes("REVIEW_STAGES"));
    assert.ok(review.includes("Studio users cannot self-approve"));
    assert.ok(!review.includes("reviewTitleWorkflow"));
    assert.ok(!review.includes("submitLoopLicense"));
  });
});
