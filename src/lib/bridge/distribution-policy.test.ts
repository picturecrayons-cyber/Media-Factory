import test from "node:test";
import assert from "node:assert/strict";
import {
  assertPublicationCanReauthorize,
  effectiveDistributionStatus,
  JANANAM_TVOD_TITLE_ID,
  requiresJananamTvodTerms,
} from "./workflow-policy.ts";

test("Jananam 80:20 TVOD requirement is title-scoped", () => {
  assert.equal(requiresJananamTvodTerms(JANANAM_TVOD_TITLE_ID), true);
  assert.equal(requiresJananamTvodTerms("f15e0a5385aaf8365f6ad730de747da0"), false);
  assert.equal(requiresJananamTvodTerms("858f0ec5a11bc9acd2e9c20266541a3a"), false);
  assert.equal(requiresJananamTvodTerms("unrelated-title"), false);
});

test("revocation takes precedence over a future publication window", () => {
  assert.equal(
    effectiveDistributionStatus("AUTHORIZED", "2026-12-12T10:00:00.000Z", "2036-09-27T00:00:00.000Z", Date.parse("2026-12-13T00:00:00.000Z")),
    "REVOKED",
  );
});

test("expired status is distinct from revoked status", () => {
  assert.equal(
    effectiveDistributionStatus("LIVE", null, "2026-12-12T00:00:00.000Z", Date.parse("2026-12-13T00:00:00.000Z")),
    "EXPIRED",
  );
  assert.equal(
    effectiveDistributionStatus("AUTHORIZED", null, "2036-09-27T00:00:00.000Z", Date.parse("2026-12-13T00:00:00.000Z")),
    "AUTHORIZED",
  );
});

test("a revoked status remains revoked even if the timestamp is absent", () => {
  assert.equal(effectiveDistributionStatus("REVOKED", null, "2036-09-27T00:00:00.000Z"), "REVOKED");
});


test("a revoked publication cannot be reactivated by reauthorization", () => {
  assert.throws(
    () => assertPublicationCanReauthorize("REVOKED", null),
    /separate, independently approved authorization is required/,
  );
  assert.throws(
    () => assertPublicationCanReauthorize("AUTHORIZED", "2026-12-12T10:00:00.000Z"),
    /separate, independently approved authorization is required/,
  );
  assert.doesNotThrow(() => assertPublicationCanReauthorize("EXPIRED", null));
  assert.doesNotThrow(() => assertPublicationCanReauthorize("AUTHORIZED", null));
});
