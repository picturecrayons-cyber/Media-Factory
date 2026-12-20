import assert from "node:assert/strict";
import test from "node:test";
import {
  EMPTY_ORGANIZATION_PROFILE,
  agreementPartyBlock,
  billingHeader,
  canEditOrganizationProfile,
  canViewOrganizationProfile,
  isStreamVistaAuthorisedOwnerCandidate,
  isValidGstin,
  isValidIfsc,
  isValidPan,
  maskGstin,
  maskPan,
  maskTail,
  organizationCompleteness,
  organizationWorkflowSteps,
  requiredOrganizationDocuments,
  validateOrganizationProfile,
  type OrganizationProfileInput,
  type OrganizationProfileRecord,
} from "./organization-profile.ts";

const valid: OrganizationProfileInput = {
  ...EMPTY_ORGANIZATION_PROFILE,
  bannerName: "New Darsan Creations",
  entityType: "proprietorship",
  legalName: "K. Mathew",
  signatoryName: "K. Mathew",
  signatoryRole: "Proprietor",
  registeredAddress: "Kuttampuzha, Ernakulam",
  state: "Kerala",
  pinCode: "686691",
  phone: "9876543210",
  billingEmail: "billing@example.com",
  gstRegistered: true,
  gstin: "32ABCDE1234F1Z5",
  pan: "ABCDE1234F",
  payoutAccountHolder: "K. Mathew",
  payoutAccountNumber: "123456789012",
  payoutAccountNumberConfirm: "123456789012",
  payoutIfsc: "SBIN0123456",
};

test("GSTIN, PAN and IFSC format validation", () => {
  assert.equal(isValidGstin("32ABCDE1234F1Z5"), true);
  assert.equal(isValidGstin("32ABCDE1234F1Z"), false);
  assert.equal(isValidPan("ABCDE1234F"), true);
  assert.equal(isValidPan("ABCD1234F"), false);
  assert.equal(isValidIfsc("SBIN0123456"), true);
  assert.equal(isValidIfsc("SBIN1123456"), false);
});

test("valid proprietorship profile passes; GSTIN/PAN mismatch is caught", () => {
  assert.deepEqual(validateOrganizationProfile(valid, { payoutAlreadyOnFile: false }), []);
  const errors = validateOrganizationProfile(
    { ...valid, pan: "FGHIJ5678K" },
    { payoutAlreadyOnFile: false },
  );
  assert.ok(errors.some((e) => e.includes("GSTIN does not contain the PAN")));
});

test("not GST registered needs no GSTIN; company needs registration number", () => {
  assert.deepEqual(
    validateOrganizationProfile(
      { ...valid, gstRegistered: false, gstin: "" },
      { payoutAlreadyOnFile: false },
    ),
    [],
  );
  const errors = validateOrganizationProfile(
    { ...valid, entityType: "private_limited", registrationNumber: "" },
    { payoutAlreadyOnFile: false },
  );
  assert.ok(errors.some((e) => e.includes("CIN")));
});

test("payout change requires matching confirmation and explicit re-confirmation", () => {
  const mismatch = validateOrganizationProfile(
    { ...valid, payoutAccountNumberConfirm: "999999999999" },
    { payoutAlreadyOnFile: true },
  );
  assert.ok(mismatch.some((e) => e.includes("do not match")));
  const unconfirmed = validateOrganizationProfile(valid, { payoutAlreadyOnFile: true });
  assert.ok(unconfirmed.some((e) => e.includes("Confirm the payout bank change")));
  assert.deepEqual(
    validateOrganizationProfile(
      { ...valid, payoutChangeConfirmed: true },
      { payoutAlreadyOnFile: true },
    ),
    [],
  );
});

test("masking never reveals full PAN, GSTIN or bank account", () => {
  assert.equal(maskPan("ABCDE1234F"), "AB•••4F");
  assert.ok(!maskGstin("32ABCDE1234F1Z5")!.includes("ABCDE1234F"));
  assert.equal(maskTail("123456789012"), "••••••••9012");
  assert.equal(maskTail(""), null);
});

const record: OrganizationProfileRecord = {
  organizationId: null,
  bannerName: "New Darsan Creations",
  entityType: "proprietorship",
  legalName: "K. Mathew",
  signatoryName: "K. Mathew",
  signatoryRole: "Proprietor",
  registeredAddress: "Kuttampuzha, Ernakulam",
  state: "Kerala",
  pinCode: "686691",
  phone: "9876543210",
  billingEmail: "billing@example.com",
  gstRegistered: true,
  gstinMasked: maskGstin("32ABCDE1234F1Z5"),
  panMasked: maskPan("ABCDE1234F"),
  registrationNumber: null,
  payoutAccountHolder: "K. Mathew",
  payoutAccountNumberMasked: maskTail("123456789012"),
  payoutIfsc: "SBIN0123456",
  payoutBankName: null,
  payoutBranch: null,
  payoutUpiMasked: null,
  verificationStatus: "pending",
  updatedAt: null,
};

test("completeness gates agreement, invoice and payout separately", () => {
  const full = organizationCompleteness(record);
  assert.equal(full.agreementReady, true);
  assert.equal(full.invoiceReady, true);
  assert.equal(full.payoutReady, true);
  const empty = organizationCompleteness(null);
  assert.equal(empty.agreementReady, false);
  assert.equal(empty.invoiceReady, false);
  assert.equal(empty.payoutReady, false);
  const noBank = organizationCompleteness({ ...record, payoutAccountNumberMasked: null });
  assert.equal(noBank.agreementReady, true);
  assert.equal(noBank.payoutReady, false);
});

test("agreement party block carries no PAN, GSTIN or bank data", () => {
  const party = agreementPartyBlock(record)!;
  const serialized = JSON.stringify(party);
  assert.ok(!serialized.includes("ABCDE1234F"));
  assert.ok(!serialized.includes("123456789012"));
  assert.equal(party.legalName, "K. Mathew");
  assert.equal(agreementPartyBlock(null), null);
});

test("billing header includes GSTIN only when GST registered", () => {
  assert.equal(billingHeader({ ...record, gstin: "32ABCDE1234F1Z5" })!.gstin, "32ABCDE1234F1Z5");
  assert.equal(
    billingHeader({ ...record, gstRegistered: false, gstin: "32ABCDE1234F1Z5" })!.gstin,
    null,
  );
});

test("privacy: buyers, investors and other creators never view or edit", () => {
  const owner = { userId: "owner-1", accountType: "independent_creator", internalRole: null };
  const buyer = { userId: "buyer-1", accountType: "buyer", internalRole: null };
  const investor = { userId: "inv-1", accountType: "investor", internalRole: null };
  const otherCreator = { userId: "creator-2", accountType: "independent_creator", internalRole: null };
  const superAdmin = { userId: "admin-1", accountType: "independent_creator", internalRole: "super_admin" };
  const finance = { userId: "fin-1", accountType: "independent_creator", internalRole: "finance" };
  assert.equal(canViewOrganizationProfile(owner, "owner-1"), true);
  assert.equal(canViewOrganizationProfile(buyer, "owner-1"), false);
  assert.equal(canViewOrganizationProfile(investor, "owner-1"), false);
  assert.equal(canViewOrganizationProfile(otherCreator, "owner-1"), false);
  assert.equal(canViewOrganizationProfile(superAdmin, "owner-1"), true);
  assert.equal(canViewOrganizationProfile(finance, "owner-1"), true);
  assert.equal(canEditOrganizationProfile(owner, "owner-1"), true);
  assert.equal(canEditOrganizationProfile(buyer, "buyer-1"), false);
  assert.equal(canEditOrganizationProfile(otherCreator, "owner-1"), false);
  assert.equal(canEditOrganizationProfile(superAdmin, "owner-1"), true);
  assert.equal(canEditOrganizationProfile(finance, "owner-1"), false);
});

test("later saves keep GSTIN and bank on file when sensitive fields are blank", () => {
  const laterSave = {
    ...valid,
    gstin: "",
    pan: "",
    payoutAccountNumber: "",
    payoutAccountNumberConfirm: "",
  };
  assert.deepEqual(
    validateOrganizationProfile(laterSave, {
      payoutAlreadyOnFile: true,
      gstinAlreadyOnFile: true,
    }),
    [],
  );
  const noGstinOnFile = validateOrganizationProfile(laterSave, {
    payoutAlreadyOnFile: true,
    gstinAlreadyOnFile: false,
  });
  assert.ok(noGstinOnFile.some((e) => e.includes("GSTIN is required")));
});


test("StreamVista association candidate is exact verified Super Admin only", () => {
  assert.equal(
    isStreamVistaAuthorisedOwnerCandidate({
      email: "streamvistaltd@gmail.com",
      internalRole: "super_admin",
      emailVerified: true,
    }),
    true,
  );
  assert.equal(
    isStreamVistaAuthorisedOwnerCandidate({
      email: "streamvistaltd@gmail.com",
      internalRole: null,
      emailVerified: true,
    }),
    false,
  );
  assert.equal(
    isStreamVistaAuthorisedOwnerCandidate({
      email: "other@example.com",
      internalRole: "super_admin",
      emailVerified: true,
    }),
    false,
  );
});

test("draft can be prepared incomplete; submit still requires legal details", () => {
  const incomplete = { ...EMPTY_ORGANIZATION_PROFILE, entityType: "private_limited" as const };
  assert.deepEqual(
    validateOrganizationProfile(incomplete, { payoutAlreadyOnFile: false, draft: true }),
    [],
  );
  assert.ok(
    validateOrganizationProfile(incomplete, { payoutAlreadyOnFile: false }).some((e) =>
      e.includes("Legal name is required"),
    ),
  );
});

test("private limited workflow: association done, profile is next, not submitted", () => {
  const profile: OrganizationProfileRecord = {
    ...record,
    organizationId: "org-1",
    bannerName: "STREAMVISTA OPC PVT LTD",
    entityType: "private_limited",
    legalName: "STREAMVISTA OPC PVT LTD",
    signatoryName: null,
    signatoryRole: null,
    verificationStatus: "not_submitted",
  };
  assert.deepEqual(requiredOrganizationDocuments(profile), [
    "INCORPORATION_OR_REGISTRATION",
    "PAN_CARD",
    "SIGNATORY_ID",
    "CANCELLED_CHEQUE",
    "GST_CERTIFICATE",
  ]);
  const steps = organizationWorkflowSteps({
    profile,
    association: {
      organizationId: "org-1",
      legalName: "STREAMVISTA OPC PVT LTD",
      role: "owner",
      status: "invited",
    },
    documents: [],
  });
  assert.equal(steps[0]?.state, "done");
  assert.equal(steps[1]?.state, "next");
  assert.equal(steps.find((step) => step.key === "submit")?.state, "waiting");
  assert.equal(steps.find((step) => step.key === "verified")?.state, "waiting");
});
