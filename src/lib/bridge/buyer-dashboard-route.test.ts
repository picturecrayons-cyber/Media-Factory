import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

// Buyers arriving on Bridge must reach the buyer dashboard (/buyer) —
// not Crayons Loop and not a generic contact form (Abijith, 2026-12-27).
test("buyer-intent surfaces route to /buyer, never Loop or contact", () => {
  const home = read("../../routes/index.tsx");
  assert.match(home, /Explore catalogue/);
  assert.match(home, /Browse catalogue/);
  assert.match(home, /href="\/buyer"/);
  assert.doesNotMatch(home, /Open buyer dashboard/);
  assert.doesNotMatch(home, /crayonsloop\.in/);
  assert.doesNotMatch(home, /href="\/for-buyers"/);
  assert.doesNotMatch(home, /search=\{\{ film:/);

  const shell = read("../../components/bridge/public-catalogue.tsx");
  assert.match(shell, /href="\/buyer"[^>]*>Buyer dashboard</);
  assert.match(shell, /Buying films\? <a href="\/buyer"/);

  const pricing = read("../../routes/pricing.tsx");
  assert.match(pricing, /cta: "Open buyer dashboard",\s+href: "\/buyer"/);
  assert.doesNotMatch(pricing, /audience=buyer/);
  assert.doesNotMatch(pricing, /Visit Crayons Loop/);

  const forBuyers = read("../../routes/for-buyers.tsx");
  assert.match(forBuyers, /cta="Open buyer dashboard"\s+ctaHref="\/buyer"/);
  assert.match(forBuyers, /secondaryHref="\/signup\?role=buyer"/);
  assert.doesNotMatch(forBuyers, /ctaSearch/);
});

test("buyer dashboard is the buyer workspace; guests sign in first", () => {
  const buyer = read("../../routes/buyer.tsx");
  assert.match(buyer, /createFileRoute\("\/buyer"\)/);
  assert.match(buyer, /RequireBridge allow="buyer"/);
  assert.match(buyer, /title="Buyer dashboard"/);
  const rbac = read("./rbac.ts");
  assert.match(rbac, /accountType === "buyer"\) return "\/buyer"/);
});
