import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const home = readFileSync(new URL("../../routes/index.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../../styles.css", import.meta.url), "utf8");
test("mobile home: no blank reveal, no unverified trailer CTA, poster fill eager", () => {
  assert.doesNotMatch(css, /bridge-reveal-in \{ from \{ opacity: 0/);
  // The homepage currently features one approved licensed title and has no
  // verified trailer asset. Keep the CTA hidden until a real trailer is verified.
  assert.equal((home.match(/trailerAvailable: false/g) ?? []).length, 1);
  assert.equal((home.match(/trailerAvailable: true/g) ?? []).length, 0);
  assert.match(home, /\{film\.trailerAvailable \? \(/);
  assert.match(home, /absolute inset-0 block h-full w-full object-cover/);
  // Hero posters stay eager (first paint); the featured section below the
  // fold is lazy so it never competes with the hero (media-load-speed).
  assert.match(home, /loading="eager"\n\s+fetchPriority=\{i === 0 \? "high" : "auto"\}/);
  assert.match(home, /loading="lazy"\n\s+decoding="async"/);
});
