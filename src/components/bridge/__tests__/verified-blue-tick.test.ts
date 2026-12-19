import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const gallery = readFileSync(new URL("../asset-preview-gallery.tsx", import.meta.url), "utf8");
const styles = readFileSync(new URL("../../../styles.css", import.meta.url), "utf8");
const clarity = readFileSync(new URL("../ia-clarity.tsx", import.meta.url), "utf8");

test("verified tick uses Bridge logo blue/cyan, never green", () => {
  assert.match(gallery, /bridge-verified-badge/);
  assert.match(gallery, /Verified/);
  assert.match(styles, /\.bridge-verified-tick \{ color: var\(--color-brand-blue\)/);
  assert.match(styles, /\.bridge-verified-badge \{ background-image: linear-gradient\(120deg, var\(--color-brand-blue\), var\(--color-brand-cyan\)\)/);
  assert.doesNotMatch(clarity, /emerald/);
  assert.match(clarity, /text-brand-blue/);
});
