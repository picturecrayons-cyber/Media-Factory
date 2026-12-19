import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("submit form shows only film basics, channels and declaration", () => {
  const src = read("../../routes/submit-film.tsx");
  for (const banned of ["Rights scope", "Territories", "Exploitation", "Your authority", "Evidence type", "Buyer channels", "Loop lane"]) {
    assert.ok(!src.includes(`>${banned}`) && !src.includes(`"${banned}"`), banned);
  }
  assert.ok(src.includes("Submit your film"));
  assert.ok(src.includes("I own this film"));
});

test("dashboards lead with one next step and collapse secondary work", () => {
  assert.ok(read("../../components/bridge/ia-clarity.tsx").includes("Do this next"));
  assert.ok(read("../../components/bridge/revenue-catalogue.tsx").includes("useState(false)"));
  assert.ok(read("../../routes/admin.tsx").includes("All desks"));
});
