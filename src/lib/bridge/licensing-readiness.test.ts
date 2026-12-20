import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { licensingReadiness, type LicensingChecks } from "./licensing-readiness.ts";

const allOk: LicensingChecks = {
  metadata: true,
  rightsGrant: true,
  rightsEvidence: true,
  legalApproval: true,
  legalEvidence: true,
  qcPass: true,
  privateScreener: true,
  verifiedMaster: true,
  requiredArtwork: true,
  destinationPackage: true,
};

describe("licensingReadiness", () => {
  it("is ready only when every canonical check passes", () => {
    const result = licensingReadiness("LICENSING_READY", allOk);
    assert.equal(result.ready, true);
    assert.equal(result.label, "LICENSING READY");
    assert.deepEqual(result.blockers, []);
    assert.equal(result.storedStatusConflict, false);
  });

  it("stored LICENSING_READY with a DRAFT grant is NOT READY (Malayalakkara case)", () => {
    const result = licensingReadiness("LICENSING_READY", {
      ...allOk,
      rightsGrant: false,
      rightsEvidence: false,
      legalApproval: false,
      legalEvidence: false,
    });
    assert.equal(result.ready, false);
    assert.equal(result.label, "NOT READY");
    assert.equal(result.storedStatusConflict, true);
    assert.ok(result.blockers.includes("valid rights grant for title language"));
    assert.ok(result.blockers.includes("legal approval"));
  });

  it("missing evidence never becomes ready, whatever the stored status", () => {
    for (const status of ["LICENSING_READY", "LIVE_FOR_BUYERS", "LICENSED", "DELIVERED"]) {
      const result = licensingReadiness(status, { ...allOk, verifiedMaster: false });
      assert.equal(result.ready, false, status);
      assert.equal(result.label, "NOT READY", status);
    }
  });

  it("in-review titles keep their workflow label and named blockers", () => {
    const result = licensingReadiness("RIGHTS_REVIEW", { ...allOk, rightsGrant: false });
    assert.equal(result.ready, false);
    assert.equal(result.label, "RIGHTS REVIEW");
    assert.equal(result.storedStatusConflict, false);
    assert.deepEqual(result.blockers, ["valid rights grant for title language"]);
  });

  it("evidence-complete title is ready even before the stored status catches up", () => {
    const result = licensingReadiness("RIGHTS_REVIEW", allOk);
    assert.equal(result.ready, true);
    assert.equal(result.label, "LICENSING READY");
  });
});
