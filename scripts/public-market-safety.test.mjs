import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("public market metadata is sourced only from the strict Bridge publication projection", () => {
  const source = read("../src/lib/bridge/public-market.ts");
  assert.match(source, /from public\.public_loop_catalog\(\)/);
  assert.doesNotMatch(source, /from public\.bridge_titles/i);
  assert.match(source, /order by featured desc, title asc/);
});

test("public market poster endpoint rechecks publication and verified OCI poster provenance", () => {
  const source = read("../src/routes/api/public/market-poster.ts");
  assert.match(source, /from public\.public_loop_catalog\(\)/);
  assert.match(source, /a\.storage_provider = 'OCI'/);
  assert.match(source, /a\.storage_verified_at is not null/);
  assert.match(source, /a\.storage_business_state = 'ACTIVE'/);
  assert.match(source, /a\.restore_state = 'READY'/);
  assert.match(source, /a\.legal_hold is false/);
  assert.match(source, /a\.commercial_hold is false/);
  assert.match(source, /MAX_POSTER_BYTES/);
  assert.doesNotMatch(source, /master_key|playback_path/i);
});

test("homepage uses a poster market carousel and truthful empty state", () => {
  const source = read("../src/routes/index.tsx");
  assert.match(source, /function MarketBoard\(/);
  assert.match(source, /function PosterTile\(/);
  assert.match(source, /No public titles listed yet/);
  assert.match(source, /No live inventory/);
  assert.match(source, /listPublicMarketListings/);
});

test("homepage keeps the Crayons Bridge logo and core brand palette", () => {
  const source = read("../src/routes/index.tsx");
  const css = read("../src/styles.css");
  assert.match(source, /<BrandMark/);
  assert.match(css, /--color-accent:\s*#007291/i);
  assert.doesNotMatch(source, /bg-cyan-|text-cyan-|border-cyan-/);
  assert.doesNotMatch(source, /#(?:080d18|0b1220|060a12|111b2c|1e293b|263449)/i);
  assert.match(source, /bg-accent/);
  assert.match(source, /bg-surface/);
});
