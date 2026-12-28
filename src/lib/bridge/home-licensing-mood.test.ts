import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const home = readFileSync(new URL("../../routes/index.tsx", import.meta.url), "utf8");

test("licensing stage mood without faking rights/QC clearance", () => {
  // Buyer-stage mood: licensing stage, trust chips, terms in writing.
  assert.match(home, /Licensing stage · Worldwide buyers/);
  assert.match(home, /Titles on the licensing stage/);
  for (const chip of ["Rights checked", "QC reviewed", "Worldwide buyers", "Terms in writing"]) {
    assert.match(home, new RegExp(chip));
  }
  // Production rights/legal evidence currently conflicts for Jananam too.
  // All featured titles must therefore remain enquiry-only until reconciled.
  assert.equal((home.match(/liveOnLoop: true/g) ?? []).length, 0);
  assert.equal((home.match(/liveOnLoop: false/g) ?? []).length, 3);
  assert.match(home, /Distribution track record/);
  assert.match(home, /Kolumittayi/);
  assert.match(home, /Sun NXT/);
  assert.match(home, /Surya TV/);
  assert.match(home, /Asianet/);
  assert.match(home, /Historical distribution information only/);
  assert.match(home, /film\.liveOnLoop\s*\?\s*"✓ Rights cleared · QC passed/);
  // Legal-pending titles stay enquiry-open / Coming soon, never cleared.
  assert.match(home, /Licensing enquiries open · Buyer dashboard/);
  assert.match(home, /cleared badge appears only where/);
  // Selected catalogue makes no unverified availability/marketing claim.
  assert.match(home, /More titles open for buyer enquiry/);
  assert.doesNotMatch(home, /Hindi and Kannada versions are listed as available/);
  assert.doesNotMatch(home, /Selected titles marketed by Crayons Bridge/);
});
