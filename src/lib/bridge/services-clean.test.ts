import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const catalogue = readFileSync(
  new URL("../../components/bridge/public-catalogue.tsx", import.meta.url),
  "utf8",
);
const services = readFileSync(new URL("../../routes/services.tsx", import.meta.url), "utf8");
const serviceGroups = catalogue.slice(catalogue.indexOf("export function ServiceGroups"));

test("services page: approved six categories, submission prices and quote-only services", () => {
  assert.doesNotMatch(services, /Pricing policy|pricing payload|server-controlled/i);
  assert.doesNotMatch(serviceGroups, /Pricing policy|pricing payload|server-controlled/i);
  assert.match(serviceGroups, /fixed price/);
  assert.match(serviceGroups, /Free submission/);
  assert.match(serviceGroups, /Submit a story/);
  assert.match(serviceGroups, /Submit a film/);
  for (const category of [
    "Production Equipment Rentals",
    "DIT & On-set Services",
    "Cloud Storage",
    "Post-production",
    "QC & Delivery",
    "Production & Investment Support",
    "Film Project Funding & Investor Connect",
  ]) assert.ok(serviceGroups.includes(category), category);
  assert.doesNotMatch(serviceGroups, /Priority admin update|Featured listing/);
  assert.match(serviceGroups, /Request a quotation/);
  assert.match(serviceGroups, /payment never buys QC, Legal, rights or publication approval/);
  assert.doesNotMatch(serviceGroups, /Quote on enquiry/);
});
