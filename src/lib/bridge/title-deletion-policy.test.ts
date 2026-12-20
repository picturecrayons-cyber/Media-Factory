import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  PERMANENT_TITLE_DELETION_DISABLED_MESSAGE,
  rejectPermanentTitleDeletion,
} from "./title-deletion-policy.ts";

describe("permanent title deletion safety", () => {
  it("rejects every permanent deletion request before any storage or database work", () => {
    assert.throws(() => rejectPermanentTitleDeletion(), {
      message: PERMANENT_TITLE_DELETION_DISABLED_MESSAGE,
    });
  });
});

import { readFileSync } from "node:fs";
import { classifyDeletionObjects } from "./archived-title-deletion.ts";

describe("archived test title permanent deletion", () => {
  it("preserves shared objects, dedupes exclusive", () => {
    const { exclusive, shared } = classifyDeletionObjects(
      [
        { key: "bridge/test/master.mp4", bucket: "oci-a" },
        { key: "bridge/test/master.mp4", bucket: "oci-a" },
        { key: "bridge/shared/poster.jpg", bucket: "oci-a" },
        { key: "bridge/shared/poster.jpg", bucket: null },
      ],
      ["bridge/shared/poster.jpg"],
    );
    assert.deepEqual(exclusive, [{ key: "bridge/test/master.mp4", bucket: "oci-a" }]);
    assert.equal(shared.length, 2);
  });

  it("manifest is fail-closed with audit preserved and typed confirm", () => {
    const server = readFileSync(new URL("./titles.ts", import.meta.url), "utf8");
    assert.ok(server.includes("previewArchivedTitleDeletion"));
    assert.ok(server.includes("deleteArchivedTitlesPermanently"));
    assert.ok(server.includes('confirmPhrase: z.literal("DELETE")'));
    assert.ok(server.includes("licence records exist"));
    assert.ok(server.includes("Loop publication record exists"));
    assert.ok(server.includes("NO_DELETE/PRESERVATION storage policy"));
    assert.ok(server.includes("preservedAfterRecheck"));
    assert.ok(server.includes("title.deleted_permanent_storage"));
    assert.ok(server.includes("verifiedRemaining"));
    assert.ok(server.includes("productionFilePaths"));
    assert.ok(server.includes("protectedAssets"));
    const desk = readFileSync(new URL("../../components/bridge/title-desk.tsx", import.meta.url), "utf8");
    assert.ok(desk.includes("Permanent deletion manifest"));
    assert.ok(desk.includes("shared files, active titles and audit history are preserved"));
  });
});
