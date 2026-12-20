import test from "node:test";
import assert from "node:assert/strict";
import {
  buyerGateDisplayState,
  buyerReleaseExclusion,
  missingBuyerGateEvidence,
  type BuyerGateEvidence,
} from "./buyer-release-gates.ts";

const fullEvidence: BuyerGateEvidence = {
  qcPassed: true,
  legalApproved: true,
  validGrant: true,
  verifiedMasterAndArtwork: true,
  destinationPackageReady: true,
  certified: { OTT: "READY", PACKAGING: "COMPLETE", CURATION: "APPROVED", DELIVERY: null },
};
const noEvidence: BuyerGateEvidence = {
  qcPassed: false,
  legalApproved: false,
  validGrant: false,
  verifiedMasterAndArtwork: false,
  destinationPackageReady: false,
  certified: { OTT: null, PACKAGING: null, CURATION: null, DELIVERY: null },
};
const readyFilm = { name: "Jananam 1947 Pranayam Thudarunnu", status: "LICENSING_READY", submissionType: "finished_film" };

test("draft, in-review, concept and test titles are excluded from Buyer Release", () => {
  assert.match(buyerReleaseExclusion({ name: "Pranayam 1947", status: "RIGHTS_REVIEW" }) ?? "", /LICENSING_READY/);
  assert.match(buyerReleaseExclusion({ name: "Malayalakkara Residency", status: "RIGHTS_REVIEW" }) ?? "", /LICENSING_READY/);
  assert.match(buyerReleaseExclusion({ name: "test story", status: "LICENSING_READY", submissionType: "story_concept" }) ?? "", /Story/);
  assert.match(buyerReleaseExclusion({ name: "TESTSISJSHjShv", status: "LICENSING_READY" }) ?? "", /Test/);
  assert.equal(buyerReleaseExclusion(readyFilm), null);
});

test("no gate certifies without its canonical evidence", () => {
  for (const gate of ["OTT", "PACKAGING", "CURATION", "DELIVERY"] as const) {
    assert.ok(missingBuyerGateEvidence(readyFilm, gate, noEvidence).length > 0, gate);
    assert.deepEqual(missingBuyerGateEvidence(readyFilm, gate, fullEvidence), [], gate);
  }
});

test("delivery cannot skip the other gates, but needs no pre-existing package", () => {
  const missing = missingBuyerGateEvidence(readyFilm, "DELIVERY", {
    ...fullEvidence,
    destinationPackageReady: false,
    certified: { OTT: null, PACKAGING: "COMPLETE", CURATION: null, DELIVERY: null },
  });
  assert.ok(!missing.some((m) => m.includes("destination package")));
  assert.ok(missing.some((m) => m.includes("OTT gate")));
  assert.ok(missing.some((m) => m.includes("CURATION gate")));
});

test("display state is PENDING until a certification is actually stored", () => {
  assert.equal(buyerGateDisplayState("OTT", null), "PENDING");
  assert.equal(buyerGateDisplayState("OTT", "HOLD"), "PENDING");
  assert.equal(buyerGateDisplayState("OTT", "READY"), "READY");
  assert.equal(buyerGateDisplayState("PACKAGING", "READY"), "BLOCKED");
  assert.equal(buyerGateDisplayState("DELIVERY", "REVOKED"), "BLOCKED");
});
