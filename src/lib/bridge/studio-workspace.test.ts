import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Studio workspace page structure", () => {
  it("keeps the overview compact and links to the dedicated Studio modules", () => {
    const studio = read("../../routes/studio.tsx");
    const shell = read("../../components/bridge/shell.tsx");
    for (const route of ["/studio/films", "/studio/stories", "/studio/qc-rights", "/studio/dit", "/deliveries", "/account"]) {
      assert.ok(shell.includes(route), `missing Studio module route: ${route}`);
    }
    assert.ok(!studio.includes("DitAgentDesk"));
    assert.ok(!studio.includes("MyStoryConcepts"));
    assert.ok(!studio.includes("Coming soon"));
    assert.ok(!studio.includes("Studio modules"));
  });

  it("keeps Studio navigation role-specific", () => {
    const shell = read("../../components/bridge/shell.tsx");
    assert.ok(shell.includes('{ to: "/studio/films", label: "Films" }'));
    assert.ok(shell.includes('{ to: "/studio/stories", label: "Stories" }'));
    assert.ok(shell.includes('{ to: "/studio/qc-rights", label: "QC & Rights" }'));
    assert.ok(shell.includes('{ to: "/studio/dit", label: "DIT & Storage" }'));
    assert.ok(shell.includes('return [...accountNavigation[actor.accountType], { to: "/account", label: "Account" }]'));
  });

  it("gates every dedicated Studio page with the existing server-backed Studio route gate", () => {
    for (const path of [
      "../../routes/studio.films.tsx",
      "../../routes/studio.stories.tsx",
      "../../routes/studio.qc-rights.tsx",
      "../../routes/studio.dit.tsx",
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
    assert.match(alias, /throw redirect\(\{ to: "\/title\/\$id", params: \{ id: params\.id \} \}\)/);
  });

  it("keeps customer Deliveries focused on persisted requests, not the full title catalogue", () => {
    const deliveries = read("../../routes/deliveries.tsx");
    assert.ok(deliveries.includes("listMyBridgeDeliveryRequests"));
    assert.ok(deliveries.includes("No active deliveries"));
    assert.ok(deliveries.includes("Pending"));
    assert.ok(deliveries.includes("In Progress"));
    assert.ok(deliveries.includes("Delivered"));
    assert.ok(deliveries.includes("Rejected / Action Required"));
    assert.ok(!deliveries.includes("function DeliveryList"));
    assert.ok(!deliveries.includes("My title workspaces"));
    assert.ok(!deliveries.includes('to="/title/$id"'));
    assert.match(deliveries, /actor\.internalRole === "admin" \|\| actor\.internalRole === "super_admin"/);
  });

  it("keeps QC and Rights page informational rather than adding Studio approval actions", () => {
    const review = read("../../routes/studio.qc-rights.tsx");
    assert.ok(review.includes("REVIEW_STAGES"));
    assert.ok(review.includes("Studio users cannot self-approve"));
    assert.ok(!review.includes("reviewTitleWorkflow"));
    assert.ok(!review.includes("submitLoopLicense"));
  });
});
