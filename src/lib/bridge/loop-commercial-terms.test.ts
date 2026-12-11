import assert from "node:assert/strict";
import test from "node:test";
import {
  JANANAM_AGREEMENT_VERSION,
  JANANAM_TITLE_ID,
  validateLoopCommercialTerms,
} from "./loop-commercial-terms.ts";

const jananamTerms = {
  rightsOwnerSharePct: 80,
  distributorSharePct: 20,
  exploitationModel: "TVOD",
  agreementVersion: JANANAM_AGREEMENT_VERSION,
};

test("Jananam alone requires its approved 80:20 TVOD agreement", () => {
  assert.equal(validateLoopCommercialTerms(JANANAM_TITLE_ID, jananamTerms, ["TVOD"], "NON_EXCLUSIVE").valid, true);
  assert.equal(validateLoopCommercialTerms(JANANAM_TITLE_ID, jananamTerms, ["TVOD"], "EXCLUSIVE").valid, false);
  assert.equal(validateLoopCommercialTerms(JANANAM_TITLE_ID, {
    ...jananamTerms,
    distributorSharePct: 35,
  }, ["TVOD"], "NON_EXCLUSIVE").valid, false);
  assert.equal(validateLoopCommercialTerms(JANANAM_TITLE_ID, {
    ...jananamTerms,
    agreementVersion: "another-agreement",
  }, ["TVOD"], "NON_EXCLUSIVE").valid, false);
});

test("Pranayam and Malayalakkara use their own recorded terms, not Jananam's split", () => {
  const independentTerms = {
    rightsOwnerSharePct: 65,
    distributorSharePct: 35,
    exploitationModel: "TVOD",
    agreementVersion: "independent-title-agreement-v1",
  };
  for (const titleId of [
    "f15e0a5385aaf8365f6ad730de747da0",
    "858f0ec5a11bc9acd2e9c20266541a3a",
  ]) {
    assert.equal(validateLoopCommercialTerms(titleId, independentTerms, ["TVOD"], "NON_EXCLUSIVE").valid, true);
    assert.equal(validateLoopCommercialTerms(titleId, independentTerms, ["TVOD"], "EXCLUSIVE").valid, true);
    assert.equal(validateLoopCommercialTerms(titleId, independentTerms, ["SVOD"], "NON_EXCLUSIVE").valid, false);
    assert.equal(validateLoopCommercialTerms(titleId, independentTerms, ["TVOD"]).valid, false);
  }
});

test("other titles fail closed for missing, invalid or incomplete commercial terms", () => {
  const titleId = "f15e0a5385aaf8365f6ad730de747da0";
  assert.equal(validateLoopCommercialTerms(titleId, undefined, ["TVOD"], "NON_EXCLUSIVE").valid, false);
  assert.equal(validateLoopCommercialTerms(titleId, {
    rightsOwnerSharePct: 65,
    distributorSharePct: 30,
    exploitationModel: "TVOD",
    agreementVersion: "independent-title-agreement-v1",
  }, ["TVOD"], "NON_EXCLUSIVE").valid, false);
  assert.equal(validateLoopCommercialTerms(titleId, {
    rightsOwnerSharePct: 65,
    distributorSharePct: 35,
    exploitationModel: "TVOD",
  }, ["TVOD"], "NON_EXCLUSIVE").valid, false);
});
