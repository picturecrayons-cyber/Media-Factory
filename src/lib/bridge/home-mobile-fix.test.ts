import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const home = readFileSync(new URL("../../routes/index.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../../styles.css", import.meta.url), "utf8");
test("mobile home: no blank reveal, honest trailer, poster fill eager", () => {
  assert.doesNotMatch(css, /bridge-reveal-in \{ from \{ opacity: 0/);
  assert.equal((home.match(/trailerAvailable: false/g) ?? []).length, 2);
  assert.equal((home.match(/trailerAvailable: true/g) ?? []).length, 1);
  assert.match(home, /\{film\.trailerAvailable \? \(/);
  assert.match(home, /absolute inset-0 block h-full w-full object-cover/);
  assert.doesNotMatch(home, /loading="lazy"\n\s+decoding="async"\n\s+\/>\n\s+<\/div>/);
});
