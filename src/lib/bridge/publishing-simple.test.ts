import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluatePublishPreflight,
  publishingCardAction,
  termsSummaryLine,
  type PublishFacts,
} from "./publishing-simple.ts";

const PRANAYAM = "f15e0a5385aaf8365f6ad730de747da0";
const MALAYALAKKARA = "858f0ec5a11bc9acd2e9c20266541a3a";

function readyFacts(overrides: Partial<PublishFacts> = {}): PublishFacts {
  return {
    titleId: MALAYALAKKARA,
    titleName: "Malayalakkara Residency",
    titleLanguage: "Malayalam",
    titleStatus: "LICENSING_READY",
    allowlisted: true,
    alreadyPublished: false,
    licence: {
      id: "lic-1",
      status: "APPROVED",
      ownerAccepted: true,
      windowStart: "2026-12-20T00:00:00.000Z",
      windowEnd: "2031-12-20T00:00:00.000Z",
    },
    terms: {
      ownerSharePct: 80,
      distributorSharePct: 20,
      termYears: 5,
      windowStart: "2026-12-20T00:00:00.000Z",
      windowEnd: "2031-12-20T00:00:00.000Z",
      languages: ["Malayalam"],
      territories: ["WORLDWIDE"],
      exclusivity: "NON_EXCLUSIVE",
      model: "TVOD",
      rentInr: 99,
      agreementVersion: "jananam-digital-nonexclusive-tvod-80-20-v1",
    },
    grantValid: true,
    grantWindowMatchesLicence: true,
    agreementDocPresent: true,
    chainDocPresent: true,
    evidenceProblem: null,
    qcPassed: true,
    certs: { ott: true, packaging: true, curation: true, delivery: true },
    masterPresent: true,
    posterPresent: true,
    ...overrides,
  };
}

// ------------------------------------------------------------- card map

test("card: checking is disabled, never offers publish on unknown state", () => {
  const a = publishingCardAction({ queryState: "loading", readinessPresent: false, published: false, oneMissing: null });
  assert.equal(a.kind, "checking");
  assert.equal(a.label, "Checking…");
  assert.equal(a.disabled, true);
});

test("card: error or missing readiness is Retry, fail closed", () => {
  for (const input of [
    { queryState: "error" as const, readinessPresent: true },
    { queryState: "ready" as const, readinessPresent: false },
  ]) {
    const a = publishingCardAction({ ...input, published: false, oneMissing: null });
    assert.equal(a.kind, "retry");
    assert.equal(a.label, "Retry");
  }
});

test("card: published film is Live on Loop with View on Loop", () => {
  const a = publishingCardAction({ queryState: "ready", readinessPresent: true, published: true, oneMissing: null });
  assert.equal(a.kind, "view_loop");
  assert.equal(a.label, "View on Loop");
  assert.equal(a.statusLabel, "Live on Loop");
});

test("card: unpublished film has exactly one Review & Publish button", () => {
  const ready = publishingCardAction({ queryState: "ready", readinessPresent: true, published: false, oneMissing: null });
  assert.equal(ready.label, "Review & Publish");
  assert.equal(ready.statusLabel, "Ready to publish");
  const blocked = publishingCardAction({
    queryState: "ready",
    readinessPresent: true,
    published: false,
    oneMissing: { code: "chain_doc_missing", message: "x", fixLabel: "y", fixHref: "/title/x" },
  });
  assert.equal(blocked.label, "Review & Publish");
  assert.equal(blocked.statusLabel, "One step left");
});

// ---------------------------------------------------------- one missing

test("preflight: complete independently approved records pass", () => {
  assert.equal(evaluatePublishPreflight(readyFacts()), null);
});

test("preflight: a non-VALID rights grant blocks publication", () => {
  const m = evaluatePublishPreflight(readyFacts({ grantValid: false }));
  assert.equal(m?.code, "rights_grant_pending");
  assert.match(m!.message, /rights grant is not VALID/);
});

test("preflight: owner acceptance alone cannot approve or publish", () => {
  const m = evaluatePublishPreflight(readyFacts({
    titleStatus: "RIGHTS_REVIEW",
    licence: {
      id: "lic-1",
      status: "OWNER_ACCEPTED",
      ownerAccepted: true,
      windowStart: "2026-12-20T00:00:00.000Z",
      windowEnd: "2031-12-20T00:00:00.000Z",
    },
  }));
  assert.equal(m?.code, "legal_review_pending");
  assert.match(m!.message, /Independent Legal approval is still pending/);
  assert.equal(m?.fixHref, "/admin/licensing");
});

test("preflight: already published is idempotent, nothing missing", () => {
  assert.equal(evaluatePublishPreflight(readyFacts({ alreadyPublished: true, chainDocPresent: false })), null);
});

test("preflight: Andaal is explicitly blocked first, even if allowlisted", () => {
  const m = evaluatePublishPreflight(readyFacts({ titleName: "Andaal", chainDocPresent: false }));
  assert.equal(m?.code, "andaal_blocked");
});

test("preflight: non-allowlisted film is blocked", () => {
  assert.equal(evaluatePublishPreflight(readyFacts({ allowlisted: false }))?.code, "not_allowlisted");
});

test("preflight: Pranayam signed 3-year term mismatches agreed 5 years", () => {
  const facts = readyFacts({ titleId: PRANAYAM, titleName: "Pranayam 1947" });
  facts.terms = { ...facts.terms!, termYears: 3 };
  const m = evaluatePublishPreflight(facts);
  assert.equal(m?.code, "terms_mismatch");
  assert.match(m!.message, /3 years.*5 years/);
  assert.match(m!.fixLabel, /re-sign/);
});

test("preflight: Malayalakkara term years come from the signed record, not hardcoded", () => {
  const facts = readyFacts();
  facts.terms = { ...facts.terms!, termYears: 3 };
  assert.equal(evaluatePublishPreflight(facts), null);
});

test("preflight: language mismatch returns one re-sign missing thing", () => {
  const facts = readyFacts();
  facts.terms = { ...facts.terms!, languages: ["Telugu"] };
  const m = evaluatePublishPreflight(facts);
  assert.equal(m?.code, "terms_mismatch");
  assert.match(m!.message, /Telugu.*Malayalam/);
});

test("preflight: missing signed rent is not assumed to be ₹99", () => {
  const facts = readyFacts();
  facts.terms = { ...facts.terms!, rentInr: null };
  const m = evaluatePublishPreflight(facts);
  assert.equal(m?.code, "terms_mismatch");
  assert.match(m!.message, /not recorded/);
});

test("preflight: share, territory, exclusivity and model mismatches block", () => {
  for (const patch of [
    { ownerSharePct: 50, distributorSharePct: 50 },
    { territories: ["IN"] },
    { exclusivity: "EXCLUSIVE" },
    { model: "SVOD" },
    { rentInr: 149 },
  ]) {
    const facts = readyFacts();
    facts.terms = { ...facts.terms!, ...patch };
    assert.equal(evaluatePublishPreflight(facts)?.code, "terms_mismatch", JSON.stringify(patch));
  }
});

test("preflight: missing chain-of-title is the one missing thing", () => {
  const m = evaluatePublishPreflight(readyFacts({ chainDocPresent: false }));
  assert.equal(m?.code, "chain_doc_missing");
  assert.match(m!.message, /chain-of-title/);
});

test("preflight: exactly one missing thing — earliest in order wins", () => {
  const m = evaluatePublishPreflight(
    readyFacts({ chainDocPresent: false, qcPassed: false, certs: { ott: false, packaging: false, curation: false, delivery: false } }),
  );
  assert.equal(m?.code, "chain_doc_missing");
});

test("preflight: missing certification blocks and is never auto-certified", () => {
  const m = evaluatePublishPreflight(
    readyFacts({ certs: { ott: true, packaging: false, curation: true, delivery: true } }),
  );
  assert.equal(m?.code, "cert_missing");
  assert.match(m!.message, /Consumer packaging/);
});

test("preflight: missing QC blocks before certifications", () => {
  const m = evaluatePublishPreflight(
    readyFacts({ qcPassed: false, certs: { ott: false, packaging: true, curation: true, delivery: true } }),
  );
  assert.equal(m?.code, "qc_missing");
});

test("preflight: unsigned licence and evidence problem block in order", () => {
  assert.equal(
    evaluatePublishPreflight(readyFacts({ licence: null }))?.code,
    "licence_not_signed",
  );
  assert.equal(
    evaluatePublishPreflight(readyFacts({ evidenceProblem: "Evidence was rejected." }))?.code,
    "evidence_problem",
  );
});

test("terms line shows recorded terms only", () => {
  assert.equal(
    termsSummaryLine(readyFacts().terms),
    "80:20 share · 5 years · WORLDWIDE · Malayalam · non-exclusive · TVOD rent ₹99",
  );
  assert.equal(termsSummaryLine(null), "Terms on record: not recorded yet");
  assert.match(termsSummaryLine({ ...readyFacts().terms!, rentInr: null }), /rent not recorded/);
});
