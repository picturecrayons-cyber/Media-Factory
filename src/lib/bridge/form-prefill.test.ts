import assert from "node:assert/strict";
import test from "node:test";
import {
  applyFormPrefill,
  buildFormPrefill,
  categoryForAccountType,
  hasPrefillValues,
} from "./form-prefill.ts";

test("guest (no actor) gets no prefill", () => {
  assert.equal(buildFormPrefill(null), null);
  assert.equal(buildFormPrefill(undefined), null);
  assert.equal(buildFormPrefill({ displayName: " ", email: "" }), null);
  assert.equal(hasPrefillValues(null), false);
});

test("signed-in actor prefills name, email and organisation", () => {
  const prefill = buildFormPrefill({
    displayName: "Abijith",
    email: "owner@example.com",
    organizationName: "Crayons Pictures",
    accountType: "independent_creator",
  });
  assert.deepEqual(prefill, {
    contactName: "Abijith",
    email: "owner@example.com",
    companyName: "Crayons Pictures",
    phone: "",
    category: "PRODUCER",
  });
});

test("phone and banner come from the user's own organisation profile", () => {
  const prefill = buildFormPrefill(
    { displayName: "Studio User", email: "s@example.com", organizationName: null, accountType: "studio" },
    { bannerName: "New Darsan Creations", legalName: "K. Mathew", phone: "9876543210" },
  );
  assert.equal(prefill?.companyName, "New Darsan Creations");
  assert.equal(prefill?.phone, "9876543210");
  assert.equal(prefill?.category, "STUDIO");
});

test("account type maps to contact category; unknown stays null", () => {
  assert.equal(categoryForAccountType("buyer"), "BUYER");
  assert.equal(categoryForAccountType("investor"), "OTHER");
  assert.equal(categoryForAccountType("something_else"), null);
  assert.equal(categoryForAccountType(null), null);
});

test("applyFormPrefill fills only empty fields, never clobbers typing", () => {
  const prefill = buildFormPrefill({
    displayName: "Account Name",
    email: "account@example.com",
    organizationName: "Account Org",
    accountType: "buyer",
  });
  const typed = { contactName: "Typed Name", email: "", companyName: "", phone: "111" };
  const merged = applyFormPrefill(typed, { ...prefill!, phone: "222" });
  assert.deepEqual(merged, {
    contactName: "Typed Name",
    email: "account@example.com",
    companyName: "Account Org",
    phone: "111",
  });
  // Idempotent / guest-safe.
  assert.deepEqual(applyFormPrefill(merged, null), merged);
  assert.deepEqual(applyFormPrefill(merged, prefill), merged);
});
