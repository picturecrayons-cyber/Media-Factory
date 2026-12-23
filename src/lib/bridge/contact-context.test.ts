import assert from "node:assert/strict";
import test from "node:test";
import { resolveContactContext } from "./contact-context.ts";

test("flagship service CTA keeps its scoped prefill", () => {
  const ctx = resolveContactContext({ service: "mastering" });
  assert.equal(ctx?.enquiryType, "MEDIA_SERVICES");
  assert.match(ctx?.message ?? "", /Mastering/);
});

test("catalogue product CTA scopes quote, buyer and investor correctly", () => {
  assert.equal(resolveContactContext({ product: "technical_qc" })?.category, "PRODUCER");
  assert.equal(resolveContactContext({ audience: "buyer" })?.enquiryType, "BUYER_ACCESS");
  assert.match(resolveContactContext({ audience: "investor" })?.message ?? "", /Investor access/);
});

test("film and audience CTAs carry context; junk fails closed", () => {
  const film = resolveContactContext({ film: "  Jananam 1947\n" });
  assert.equal(film?.enquiryType, "FILM_LICENSING");
  assert.match(film?.message ?? "", /Jananam 1947/);
  assert.equal(resolveContactContext({ audience: "investor" })?.label, "Investor access");
  assert.equal(resolveContactContext({ product: "nope", audience: "admin" }), undefined);
  assert.equal(resolveContactContext({}), undefined);
});
