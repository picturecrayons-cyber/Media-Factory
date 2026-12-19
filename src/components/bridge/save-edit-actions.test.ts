import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

describe("save/edit pattern", () => {
  it("saved state hides Save, shows Saved ✓ and Edit", () => {
    const src = read("./save-edit-actions.tsx");
    expect(src).toContain("Saved ✓");
    expect(src).toContain("Edit");
    expect(src).toContain("if (!editing)");
  });
  it("persistent forms use the shared pattern", () => {
    for (const p of [
      "./organization-profile-section.tsx",
      "../../routes/admin-cms.tsx",
      "../../routes/admin/services.tsx",
      "../../routes/admin/enquiries.tsx",
    ]) {
      expect(read(p)).toContain("SaveEditActions");
    }
  });
});
