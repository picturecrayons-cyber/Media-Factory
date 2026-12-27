import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const home = readFileSync(new URL("../../routes/index.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../../styles.css", import.meta.url), "utf8");
test("mobile home: no blank reveal, honest Loop state, poster fill eager", () => {
  assert.doesNotMatch(css, /bridge-reveal-in \{ from \{ opacity: 0/);
  // Only Jananam is live on Loop; legal-blocked titles are Coming soon,
  // never marketed with a generic trailer/plans button (2026-12-27).
  assert.equal((home.match(/liveOnLoop: false/g) ?? []).length, 2);
  assert.equal((home.match(/liveOnLoop: true/g) ?? []).length, 1);
  assert.match(home, /Coming soon/);
  assert.doesNotMatch(home, /Watch trailer with plan|crayonsloop\.in\/plans/);
  assert.doesNotMatch(home, /Opening workspace/);
  assert.match(home, /absolute inset-0 block h-full w-full object-cover/);
  // Hero posters stay eager (first paint); the featured section below the
  // fold is lazy so it never competes with the hero (media-load-speed).
  assert.match(home, /loading="eager"\n\s+fetchPriority=\{i === 0 \? "high" : "auto"\}/);
  assert.match(home, /loading="lazy"\n\s+decoding="async"/);
});
