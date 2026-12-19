import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { REPLACEMENT_ASSET_KINDS, replacementOwnerMessage } from "./asset-replacement-core.ts";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("replacement kinds map to stored asset kinds", () => {
  assert.deepEqual(REPLACEMENT_ASSET_KINDS.trailer, ["screener"]);
  assert.ok(REPLACEMENT_ASSET_KINDS.vertical_poster.includes("poster_vertical"));
  assert.match(replacementOwnerMessage("Malayalakkara Residency", ["trailer", "vertical_poster"]), /fresh trailer \+ vertical poster/);
});

test("replacement archives, notifies owner, audits; no physical delete", () => {
  const assets = read("./assets.ts");
  assert.ok(assets.includes("requestAssetReplacement"));
  assert.ok(assets.includes("archived_at = now()"));
  assert.ok(assets.includes("asset.replacement_requested"));
  assert.ok(assets.includes("bridge_notifications"));
  assert.ok(!assets.includes("deleteObject"), "storage object is retained, not deleted");
  const title = read("../../routes/title.$id.tsx");
  assert.ok(title.includes("Request fresh trailer + vertical poster"));
  assert.ok(title.includes("replacementPending"));
  // Queue stores posters as POSTER; request alone opens a missing slot;
  // archived artwork is never served by the public featured endpoints.
  assert.ok(assets.includes('"POSTER", "POSTER_VERTICAL"'));
  assert.ok(assets.includes("bridge_audit_logs"));
  for (const route of ["../../routes/api/public/featured-poster.ts", "../../routes/api/public/featured-trailer.ts"]) {
    assert.ok(read(route).includes("archived_at' is null"), route);
  }
});
