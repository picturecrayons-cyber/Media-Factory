import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const home = readFileSync(new URL("../../routes/index.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../../styles.css", import.meta.url), "utf8");
test("public Bridge home keeps private title catalogue off the page", () => {
  assert.doesNotMatch(css, /bridge-reveal-in \{ from \{ opacity: 0/);
  assert.match(home, /const FEATURED:[\s\S]*?= \[\];/);
  assert.doesNotMatch(home, /jananam-1947-pranayam-thudarunnu|pranayam-1947|malayalakkara-residency/);
  assert.match(home, /Films belong on the screen\. Private deals stay private\./);
  assert.match(home, /Submitted titles, ownership evidence, rights status, buyer terms and investor materials/);
});
