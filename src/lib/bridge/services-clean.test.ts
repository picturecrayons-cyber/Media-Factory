import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const catalogue = readFileSync(
  new URL("../../components/bridge/public-catalogue.tsx", import.meta.url),
  "utf8",
);
const services = readFileSync(new URL("../../routes/services.tsx", import.meta.url), "utf8");
const serviceGroups = catalogue.slice(catalogue.indexOf("export function ServiceGroups"));

test("services page: priced actions first, quote services compact, no policy clutter", () => {
  // No internal pricing-policy wording on the public selling surface.
  assert.doesNotMatch(services, /Pricing policy|pricing payload|server-controlled/i);
  assert.doesNotMatch(serviceGroups, /Pricing policy|pricing payload|server-controlled/i);
  // Prices up front: fixed Story fee and free Finished Film are the two cards.
  assert.match(serviceGroups, /fixed price/);
  assert.match(serviceGroups, /Free submission/);
  assert.match(serviceGroups, /Submit a story/);
  assert.match(serviceGroups, /Submit a film/);
  // Quote services are one compact list with a single quote-first note,
  // not a badge repeated on every card.
  assert.match(serviceGroups, /Quote first · no payment to enquire/);
  assert.equal((serviceGroups.match(/Quote on enquiry/g) ?? []).length, 0);
  assert.match(serviceGroups, /Request quote/);
  // Honest terms stated once; buyer/investor offers are links, not sections.
  assert.match(serviceGroups, /payment never buys approval/);
  assert.doesNotMatch(serviceGroups, /For buyers|For investors|Access review required/);
  assert.match(services, /Services for your film\./);
});
