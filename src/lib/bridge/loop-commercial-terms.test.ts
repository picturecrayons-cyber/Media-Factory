import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { JANANAM_AGREEMENT_VERSION, JANANAM_TITLE_ID, validateLoopCommercialTerms } from "./loop-commercial-terms.ts";

describe("Loop title-specific commercial terms", () => {
  it("enforces Jananam's explicit 80:20 TVOD agreement only for Jananam", () => {
    const terms = {
      rightsOwnerSharePct: 80,
      distributorSharePct: 20,
      exploitationModel: "TVOD",
      agreementVersion: JANANAM_AGREEMENT_VERSION,
    };
    assert.equal(validateLoopCommercialTerms(JANANAM_TITLE_ID, terms, ["TVOD"]).valid, true);
    assert.equal(validateLoopCommercialTerms(JANANAM_TITLE_ID, { ...terms, distributorSharePct: 25 }, ["TVOD"]).valid, false);
    assert.equal(validateLoopCommercialTerms(JANANAM_TITLE_ID, { ...terms, agreementVersion: "other" }, ["TVOD"]).valid, false);
  });

  it("accepts each other title's own recorded split and matching model", () => {
    const titleSpecificTerms = {
      rightsOwnerSharePct: 100,
      distributorSharePct: 0,
      exploitationModel: "SVOD",
      agreementVersion: "title-specific-agreement-v1",
    };
    assert.equal(validateLoopCommercialTerms("other-film-id", titleSpecificTerms, ["SVOD"]).valid, true);
    assert.equal(validateLoopCommercialTerms("other-film-id", titleSpecificTerms, ["TVOD"]).valid, false);
  });

  it("fails closed for missing or invalid commercial terms", () => {
    assert.equal(validateLoopCommercialTerms("other-film-id", undefined).valid, false);
    assert.equal(validateLoopCommercialTerms("other-film-id", {
      rightsOwnerSharePct: 80,
      distributorSharePct: 25,
      exploitationModel: "TVOD",
    }).valid, false);
  });
});
