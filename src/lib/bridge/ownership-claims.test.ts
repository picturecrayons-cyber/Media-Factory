import assert from "node:assert/strict";
import test from "node:test";
import { assertLegalOwnershipReviewer } from "./ownership-claims-policy.ts";

// Keep this matrix separate from broad Super Admin permissions: ownership decisions are a Legal duty.\ntest("ownership claim review is limited to verified Legal Reviewer identities", () => {
  assert.doesNotThrow(() => assertLegalOwnershipReviewer({ emailVerified: true, internalRole: "legal_reviewer" }));
  for (const actor of [
    { emailVerified: false, internalRole: "legal_reviewer" },
    { emailVerified: true, internalRole: "admin" },
    { emailVerified: true, internalRole: "super_admin" },
    { emailVerified: true, internalRole: "qc_reviewer" },
    { emailVerified: true, internalRole: null },
  ]) assert.throws(() => assertLegalOwnershipReviewer(actor), /Legal Reviewer access required/);
});
