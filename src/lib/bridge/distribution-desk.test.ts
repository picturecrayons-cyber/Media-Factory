import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
test("distribution desk shows full catalogue, not only ready queue", () => {
  const ui = read("../../routes/internal.tsx");
  assert.match(ui, /All catalogue/);
  assert.match(ui, /Catalogue: \{allTitles\.length\}/);
  assert.match(ui, /empty Ready queue means titles are blocked/);
  assert.doesNotMatch(ui, /crayonspictures\.com/);
});
test("test titles excluded and invite domain enforced", () => {
  assert.match(read("./loop-publication.ts"), /Test\/internal titles cannot be routed/);
  assert.match(read("./profiles.ts"), /@crayonspictures\.in domain only/);
  assert.match(read("./assets.ts"), /expiresIn: 900/);
});
