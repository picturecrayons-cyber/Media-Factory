import assert from "node:assert/strict";
import test from "node:test";
import { deriveOwnerNextStep } from "./owner-next-step.ts";

test("pending owner acceptance assigns the next step to the owner", () => {
  const step = deriveOwnerNextStep({ status: "RIGHTS_REVIEW", missing: [], ownerLicenseStatus: "PENDING_OWNER_ACCEPTANCE" });
  assert.equal(step.owner, "owner");
  assert.equal(step.target, "agreement");
  assert.equal(step.heading, "Your turn");
});

test("owner accepted agreement assigns review to Bridge Legal, not the owner", () => {
  const step = deriveOwnerNextStep({ status: "RIGHTS_REVIEW", missing: [], ownerLicenseStatus: "OWNER_ACCEPTED" });
  assert.equal(step.owner, "bridge_legal");
  assert.equal(step.heading, "Bridge Legal Approval");
  assert.match(step.detail, /Owner action: None/);
  assert.match(step.detail, /Bridge will notify you/);
});

test("pending legal approval alone never creates an owner signature task", () => {
  const step = deriveOwnerNextStep({ status: "RIGHTS_REVIEW", missing: [], ownerLicenseStatus: null });
  assert.equal(step.owner, "bridge");
  assert.equal(step.heading, "Bridge's turn");
});

test("missing owner submission items create an owner task", () => {
  const step = deriveOwnerNextStep({ status: "PREPARING", missing: ["Poster", "Master film"], ownerLicenseStatus: null });
  assert.equal(step.owner, "owner");
  assert.match(step.action, /Poster, Master film/);
});

test("completed title has no owner task", () => {
  const step = deriveOwnerNextStep({ status: "DELIVERED", missing: [], ownerLicenseStatus: "APPROVED" });
  assert.equal(step.owner, "none");
  assert.equal(step.heading, "Nothing to do");
});
