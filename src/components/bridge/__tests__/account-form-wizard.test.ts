import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(
  new URL("../organization-profile-section.tsx", import.meta.url),
  "utf8",
);

test("account form is a four-step wizard", () => {
  for (const step of ["Organisation", "GST & PAN", "Bank payout", "KYC documents"])
    assert.match(source, new RegExp(step.replace("&", "&amp;?")));
  assert.match(source, /Step \{step \+ 1\} of/);
  assert.match(source, />Continue</);
  assert.match(source, />Back</);
});

test("plain labels and comfortable inputs", () => {
  assert.match(source, /Who signs agreements\?/);
  assert.match(source, /Where should we pay you\?/);
  assert.match(source, /h-12/);
  assert.match(source, /text-base/);
  assert.match(source, /autoComplete="tel"/);
});
