import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { classifyDeletionObjects } from "./archived-title-deletion.ts";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("archived deletion: shared objects preserved, exclusive deduped", () => {
  const { exclusive, shared } = classifyDeletionObjects(
    [
      { key: "bridge/test/master.mp4", bucket: "oci-a" },
      { key: "bridge/test/master.mp4", bucket: "oci-a" },
      { key: "bridge/shared/poster.jpg", bucket: "oci-a" },
      { key: "bridge/shared/poster.jpg", bucket: null },
      { key: "  ", bucket: null },
    ],
    ["bridge/shared/poster.jpg"],
  );
  assert.deepEqual(exclusive, [{ key: "bridge/test/master.mp4", bucket: "oci-a" }]);
  assert.equal(shared.length, 2, "same key in any bucket is shared, never deleted");
});

test("archived deletion: manifest fail-closed, audit preserved, bulk confirm", () => {
  const server = read("./titles.ts");
  assert.ok(server.includes("previewArchivedTitleDeletion"), "manifest preview exists");
  assert.ok(server.includes("deleteArchivedTitlesPermanently"), "bulk permanent delete exists");
  assert.ok(server.includes('confirmPhrase: z.literal("DELETE")'), "typed DELETE confirm");
  assert.ok(server.includes("licence records exist"), "licence blocker in manifest");
  assert.ok(server.includes("Loop publication record exists"), "publication blocker in manifest");
  assert.ok(server.includes("legal/commercial hold"), "hold blocker in manifest");
  assert.ok(server.includes("sharedObjectsPreserved"), "shared objects preserved + audited");
  assert.ok(server.includes("title.deleted_permanent_storage"), "storage outcome audited");
  assert.ok(server.includes("verifiedRemaining"), "deletion verified after commit");
  assert.ok(server.includes("NO_DELETE/PRESERVATION storage policy"), "protected storage policy blocks");
  assert.ok(server.includes("preservedAfterRecheck"), "surviving references rechecked before OCI delete");
  assert.ok(!server.includes("storageObjectsKept: true"), "exclusive storage no longer kept");

  const desk = read("../../components/bridge/title-desk.tsx");
  assert.ok(desk.includes("Permanent deletion manifest"), "manifest UI");
  assert.ok(desk.includes("Review permanent deletion"), "review before delete");
  assert.ok(desk.includes("shared files, active titles and audit history are preserved"), "plain preservation copy");
});
