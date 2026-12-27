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
  // The cleared badge exists exactly once and is gated on liveOnLoop,
  // which only Jananam (VALID grant + legal APPROVED + QC PASSED) has.
  assert.equal((home.match(/Rights cleared · QC passed/g) ?? []).length, 1);
  assert.equal((home.match(/liveOnLoop: true/g) ?? []).length, 1);
  assert.equal((home.match(/liveOnLoop: false/g) ?? []).length, 2);
  assert.match(home, /film\.liveOnLoop\s*\?\s*"✓ Rights cleared · QC passed/);
  // Legal-pending titles stay enquiry-open / Coming soon, never cleared.
  assert.match(home, /Licensing enquiries open · Coming soon on Loop/);
  assert.match(home, /cleared badge appears only where/);
  // Selected catalogue makes no unverified availability/marketing claim.
  assert.match(home, /More titles open for buyer enquiry/);
  assert.doesNotMatch(home, /Hindi and Kannada versions are listed as available/);
  assert.doesNotMatch(home, /Selected titles marketed by Crayons Bridge/);
});
