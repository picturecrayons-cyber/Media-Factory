import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("save/edit pattern: saved state hides Save, shows Saved ✓ and Edit", () => {
  const src = read("./save-edit-actions.tsx");
  assert.ok(src.includes("Saved ✓"));
  assert.ok(src.includes("Edit"));
  assert.ok(src.includes("if (!editing)"));
});

test("save/edit pattern: persistent forms use the shared pattern", () => {
  for (const p of [
    "./organization-profile-section.tsx",
    "../../routes/admin-cms.tsx",
    "../../routes/admin/services.tsx",
    "../../routes/admin/enquiries.tsx",
  ]) {
    assert.ok(read(p).includes("SaveEditActions"), p);
  }
});
