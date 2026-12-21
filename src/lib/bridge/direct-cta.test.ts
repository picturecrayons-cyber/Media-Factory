import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
test("direct CTA: backend label + exact stage deep-link, no generic desk hunt", () => {
  const n = read("./notifications.ts");
  assert.ok(n.includes('ctaLabel: "Legal approve"'));
  assert.ok(n.includes("?stage=Business"));
  assert.ok(n.includes("?stage=Distribution"));
  assert.ok(!n.includes('target_path: "/admin",'));
  assert.ok(!n.includes("tab=licensing"));
});
test("direct CTA: panel button + title stage from URL + dashboard commands", () => {
  assert.ok(read("../../components/bridge/notifications-panel.tsx").includes("{item.ctaLabel} →"));
  assert.ok(read("../../routes/title.$id.tsx").includes("search.stage ??"));
  assert.ok(read("../../routes/dashboard.tsx").includes("Legal approve →"));
  // Review fixes: /admin desks render through the parent Outlet, and
  // Open a film goes to the full title workspace, not the 3-film desk.
  assert.ok(read("../../routes/admin.tsx").includes("<Outlet />"));
  assert.ok(read("../../routes/dashboard.tsx").includes('to="/workspace" title="Open a film'));
  assert.ok(!read("../../routes/dashboard.tsx").includes('to="/admin/titles"'));
});
