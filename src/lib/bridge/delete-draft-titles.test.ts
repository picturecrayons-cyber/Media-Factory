import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("delete draft/test titles: Super Admin only, confirm, audit, reversible first", () => {
  const server = read("./titles.ts");
  assert.ok(server.includes("archiveDraftTitle"), "per-title delete server fn exists");
  assert.ok(server.includes("deleteArchivedTitle"), "permanent delete server fn exists");
  assert.ok(server.includes("requireSuperAdmin"), "Super Admin only");
  assert.ok(server.includes("confirm: z.literal(true)"), "explicit confirm required");
  assert.ok(server.includes("title.deleted_draft_archive"), "soft delete audited");
  assert.ok(server.includes("title.deleted_permanent"), "permanent delete audited");
  assert.ok(server.includes("Only draft or test titles can be deleted"), "review/licensing/published blocked");
  assert.ok(server.includes("Typed name does not match"), "permanent delete type-name check");
  assert.ok(server.includes("licence records"), "licence blocker");
  assert.ok(server.includes("Loop publication record"), "publication blocker");

  const desk = read("../../components/bridge/title-desk.tsx");
  assert.ok(desk.includes("Delete draft"), "gallery delete button");
  assert.ok(desk.includes("Delete permanently"), "archived permanent delete button");
  assert.ok(desk.includes("canDeleteDrafts"), "buttons opt-in, creator/studio galleries unchanged");
  assert.ok(desk.includes("restore anytime from Archived"), "reversible copy is plain");

  const internal = read("../../routes/internal.tsx");
  assert.ok(internal.includes('canDeleteDrafts={actor.internalRole === "super_admin"}'), "catalog delete Super Admin only");
});
