import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isObviousTestTitle } from "./test-title.ts";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

// Abijith, 2026-12-27: Deliveries showed test/internal titles beside real
// films. Hide test + archived rows there; records are not deleted.
test("deliveries hides test and archived titles, keeps real films", () => {
  const page = read("../../routes/deliveries.tsx");
  assert.ok(page.includes("visibleDeliveryTitles"), "shared clean filter exists");
  assert.ok(page.includes("!t.archivedAt && !isObviousTestTitle(t.name)"), "archived + test hidden");
  assert.equal(page.split("visibleDeliveryTitles(").length - 1, 2, "filter used in dropdown + list");

  for (const name of [
    "INTERNAL TEST ONLY — OCI Storage E2E",
    "test For OCI UPLOAD",
    "test",
    "TEST Bridge ekdknkd",
    "hgujlh",
  ]) assert.equal(isObviousTestTitle(name), true, `hidden: ${name}`);

  for (const name of [
    "Pranayam 1947",
    "Jananam 1947 Pranayam Thudarunnu",
    "Swapna Sundari",
    "Pazhuth",
    "AANDAAL",
  ]) assert.equal(isObviousTestTitle(name), false, `shown: ${name}`);
});
