import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const home = readFileSync(new URL("../../routes/index.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../../styles.css", import.meta.url), "utf8");
test("public Bridge home keeps private title catalogue off the page", () => {
  assert.doesNotMatch(css, /bridge-reveal-in \{ from \{ opacity: 0/);
  assert.doesNotMatch(home, /const FEATURED|jananam-1947-pranayam-thudarunnu|pranayam-1947|malayalakkara-residency/);
  assert.match(home, /Films on Loop\. Business on Bridge\./);
  assert.match(home, /Submissions, rights reviews, buyer discussions and commercial terms inside authorised workspaces/);
  assert.match(home, /Private rights and buyer workspace/);
});
