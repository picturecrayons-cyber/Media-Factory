import assert from "node:assert/strict";
import test from "node:test";
import {
  BUYER_TYPES,
  BUYER_TYPE_OPTIONS,
  buyerTypesForAccount,
  isBuyerType,
  parseBuyerTypes,
} from "./buyer-types.ts";

test("defines the supported commercial Buyer capacities", () => {
  assert.deepEqual(BUYER_TYPE_OPTIONS.map((option) => option.value), [...BUYER_TYPES]);
  assert.equal(BUYER_TYPES.length, 8);
});

test("accepts multiple Buyer types and canonicalizes duplicates without changing order", () => {
  assert.deepEqual(
    parseBuyerTypes(["aggregator", "theatrical_distributor", "aggregator"]),
    ["theatrical_distributor", "aggregator"],
  );
});

test("rejects malformed or unknown Buyer types instead of silently dropping them", () => {
  assert.equal(parseBuyerTypes("theatrical_distributor"), null);
  assert.equal(parseBuyerTypes(["theatrical_distributor", "super_admin"]), null);
  assert.equal(isBuyerType("super_admin"), false);
});

test("commercial capacities are not assignable to Creator, Studio, or Investor accounts", () => {
  assert.equal(buyerTypesForAccount("independent_creator", ["sales_agent"]), null);
  assert.equal(buyerTypesForAccount("studio", ["aggregator"]), null);
  assert.equal(buyerTypesForAccount("investor", ["ott_streaming_platform"]), null);
});

test("Buyer accounts may have multiple capacities but no permission is implied", () => {
  assert.deepEqual(
    buyerTypesForAccount("buyer", ["ott_streaming_platform", "sales_agent"]),
    ["ott_streaming_platform", "sales_agent"],
  );
  assert.deepEqual(buyerTypesForAccount("buyer", []), []);
});
