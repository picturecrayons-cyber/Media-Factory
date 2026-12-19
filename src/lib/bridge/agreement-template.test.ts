import assert from "node:assert/strict";
import test from "node:test";
import {
  buildAgreementText,
  defaultTermsForTitle,
  hasPlaceholders,
  unresolvedConfirmations,
} from "./agreement-template.ts";

test("slate defaults keep unresolved terms as explicit placeholders", () => {
  for (const name of [
    "Jananam 1947 Pranayam Thudarunnu",
    "Pranayam 1947",
    "Malayalakkara Residency",
  ]) {
    const terms = defaultTermsForTitle(name);
    const text = buildAgreementText(terms);
    assert.equal(hasPlaceholders(text), true, name);
    assert.ok(unresolvedConfirmations(terms).length > 0, name);
    assert.match(text, /non-exclusive/i);
    assert.match(text, /WORLDWIDE/);
    assert.match(text, /80% to the Licensor \/ 20% to Loop/);
    assert.match(text, /₹99 per 48-hour/);
    assert.match(text, /Governing law: India/);
  }
});

test("Pranayam conflicts are surfaced, never silently assumed", () => {
  const text = buildAgreementText(defaultTermsForTitle("Pranayam 1947"));
  assert.match(text, /Telugu/);
  assert.match(text, /79:21/);
  assert.match(text, /Aha\/Arha/);
  assert.match(text, /AGR-PRN1947-WW-01/);
});

test("fully confirmed terms produce a signable text with no placeholders", () => {
  const terms = {
    ...defaultTermsForTitle("Pranayam 1947"),
    windowStart: "2026-12-20",
    windowEnd: "2031-12-19",
    chainOfTitleNote: "Chain-of-title document OWN-TEST-01 attached.",
    confirmations: [],
  };
  const text = buildAgreementText(terms);
  assert.equal(hasPlaceholders(text), false);
  assert.deepEqual(unresolvedConfirmations(terms), []);
});

test("split that does not total 100 is unresolved", () => {
  const terms = { ...defaultTermsForTitle("X"), rightsOwnerSharePct: 79, distributorSharePct: 20 };
  assert.ok(unresolvedConfirmations(terms).some((c) => c.includes("100%")));
});
