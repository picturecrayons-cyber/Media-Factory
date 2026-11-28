import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transpileModule, ModuleKind } from "typescript";
import { z } from "zod";
import * as rights from "./rights-coverage.ts";
import * as workflowPolicy from "./workflow-policy.ts";

// Execute the real server handler with isolated transport/database dependencies.
// No database or AWS requests are made by this harness.
function harness(
  grants: unknown[],
  allowed = true,
  existing = false,
  gates = {
    ott_preparation_status: "READY",
    packaging_status: "COMPLETE",
    curation_status: "APPROVED",
    delivery_status: "READY",
  },
) {
  const writes: { query: string; values: unknown[] }[] = [];
  const title = {
    id: "title-1",
    slug: "film",
    name: "Film",
    status: "LICENSED",
    language: "Malayalam",
    master_language: "Malayalam",
    master_key: "sealed/master",
    poster_key: "sealed/poster",
  };
  const sql = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("?");
    if (query.includes("from bridge_titles")) return [title];
    if (query.includes("from bridge_asset_versions")) return [{ language: "Malayalam", processing_state: "PASSED" }];
    if (query.includes("from bridge_rights_grants")) return grants;
    if (query.includes("from bridge_legal_cases")) return [{ legal_ok: true }];
    if (query.includes("from bridge_title_legal_evidence")) return [
      { id: "agreement", evidence_type: "DISTRIBUTION_AGREEMENT", upload_status: "VERIFIED", review_status: "ACCEPTED" },
      { id: "chain", evidence_type: "CHAIN_OF_TITLE", upload_status: "VERIFIED", review_status: "ACCEPTED" },
    ];
    if (query.includes("as qc_ok")) return [{ qc_ok: true }];
    if (query.includes("from bridge_title_gate_certifications")) return [gates];
    if (query.includes("select id from bridge_titles")) return [title];
    if (query.includes("select id from loop_titles"))
      return existing ? [{ id: "loop-existing" }] : [];
    writes.push({ query, values });
    return [];
  };
  Object.assign(sql, { transaction: async (fn: (tx: typeof sql) => Promise<unknown>) => fn(sql) });
  const modules: Record<string, unknown> = {
    "node:crypto": { randomUUID: () => "generated-id" },
    "@tanstack/react-start": {
      createServerFn: () => {
        const builder = {
          middleware: () => builder,
          validator: () => builder,
          handler: (handler: unknown) => handler,
        };
        return builder;
      },
    },
    zod: { z },
    "@/lib/auth/middleware": { authMiddleware: {} },
    "@/lib/db": { getSql: async () => sql },
    "./rbac": { assertPermission: () => { if (!allowed) throw new Error("Forbidden"); } },
    "./session": { requireVerifiedActor: async () => ({ userId: "operator", emailVerified: true }) },
    "./guards": { assertNotDevUser: () => {} },
    "./audit": { writeAudit: async () => {} },
    "./rights-coverage": rights,
    "./workflow-policy": workflowPolicy,
    "@/lib/bridge/loop-lanes": {
      loopStageType: (raw: string | null | undefined) =>
        (raw || "").toLowerCase().includes("series") ? "Series" : "Film",
    },
  };
  const source = readFileSync(new URL("./loop-publication.ts", import.meta.url), "utf8");
  const output = transpileModule(source, {
    compilerOptions: { module: ModuleKind.CommonJS },
  }).outputText;
  const exports: Record<string, (args: unknown) => Promise<unknown>> = {};
  runInNewContext(output, {
    exports,
    require: (name: string) => {
      assert.ok(name in modules, `Unexpected dependency: ${name}`);
      return modules[name];
    },
  });
  return { authorize: exports.authorizeLoopPublication, writes };
}

const grant = {
  id: "grant-1",
  grant_type: "DISTRIBUTION",
  status: "VALID",
  territories: ["WORLDWIDE"],
  languages: ["Malayalam"],
  media: ["CRAYONS_LOOP", "TVOD"],
  window_start: "2026-01-01T00:00:00.000Z",
  window_end: "2099-01-01T00:00:00.000Z",
  exclusivity: "NON_EXCLUSIVE",
  evidence: [{
    agreementReference: "agreement-reference-1",
    ownershipReference: "ownership-reference-1",
    sublicensing: "ALLOWED",
    promotionalRights: "INCLUDED",
    commercialTerms: { rightsOwnerSharePct: 80, distributorSharePct: 20 },
  }],
};
const data = {
  bridgeTitleId: "title-1",
  destination: "CRAYONS_LOOP",
  territories: ["WORLDWIDE"],
  languages: ["Malayalam"],
  exploitationModels: ["TVOD"],
  accessTier: "TVOD",
  windowStart: "2026-12-01T00:00:00.000Z",
  windowEnd: "2027-01-01T00:00:00.000Z",
};
const context = { userId: "operator" };

test("new and existing publications emit the status accepted by the Loop catalog", async () => {
  for (const existing of [false, true]) {
    const h = harness([grant], true, existing);
    const result = await h.authorize({ context, data });
    assert.equal((result as { status: string }).status, "AUTHORIZED");
    const publication = h.writes.find((write) =>
      write.query.includes("insert into bridge_loop_publications"),
    );
    assert.ok(publication);
    assert.equal(publication.values[3], "authorized");
    assert.match(publication.query, /authorization_status = 'authorized'/);
    assert.ok(publication.values.includes(data.territories));
    assert.ok(publication.values.includes(data.windowEnd));
  }
});

test("status alignment never bypasses operator, rights or commercial coverage", async () => {
  for (const scenario of [
    { grants: [], allowed: true, data },
    { grants: [{ ...grant, status: "REVOKED" }], allowed: true, data },
    { grants: [{ ...grant, territories: ["US"] }], allowed: true, data },
    { grants: [grant], allowed: false, data },
    { grants: [grant], allowed: true, data: { ...data, accessTier: "SVOD" } },
  ]) {
    const h = harness(scenario.grants, scenario.allowed);
    await assert.rejects(h.authorize({ context, data: scenario.data }));
    assert.equal(h.writes.length, 0);
  }
});


test("publication requires all four release certifications", async () => {
  const incompleteGateSets = [
    { ott_preparation_status: "PENDING", packaging_status: "COMPLETE", curation_status: "APPROVED", delivery_status: "READY" },
    { ott_preparation_status: "READY", packaging_status: "PENDING", curation_status: "APPROVED", delivery_status: "READY" },
    { ott_preparation_status: "READY", packaging_status: "COMPLETE", curation_status: "PENDING", delivery_status: "READY" },
    { ott_preparation_status: "READY", packaging_status: "COMPLETE", curation_status: "APPROVED", delivery_status: "PENDING" },
  ];
  for (const gates of incompleteGateSets) {
    const h = harness([grant], true, false, gates);
    await assert.rejects(h.authorize({ context, data }), /Distribution Authorization Blocked/);
    assert.equal(h.writes.length, 0);
  }
});


test("publication rejects ambiguous, unapproved, incomplete and wrong-language grant candidates", async () => {
  const cases = [
    [grant, { ...grant, id: "grant-2" }],
    [{ ...grant, status: "DRAFT" }],
    [{ ...grant, window_start: null, window_end: null }],
    [{ ...grant, evidence: [{ agreementReference: "agreement-ref", ownershipReference: "", commercialTerms: { rightsOwnerSharePct: 80, distributorSharePct: 20 } }] }],
    [{ ...grant, evidence: [{ agreementReference: "agreement-reference-1", ownershipReference: "ownership-reference-1", sublicensing: "ALLOWED", promotionalRights: "INCLUDED", commercialTerms: { rightsOwnerSharePct: 79, distributorSharePct: 20 } }] }],
    [{ ...grant, languages: ["Telugu"] }],
  ];
  for (const candidates of cases) {
    const h = harness(candidates);
    await assert.rejects(h.authorize({ context, data }), /Distribution Authorization Blocked/);
    assert.equal(h.writes.length, 0);
  }
});


test("generic OTT permission cannot authorize a Loop TVOD publication", async () => {
  for (const media of [["OTT"], ["OTT", "SVOD"], ["CRAYONS_LOOP"], ["CRAYONS_LOOP", "SVOD"]]) {
    const h = harness([{ ...grant, media }]);
    await assert.rejects(h.authorize({ context, data }), /Distribution Authorization Blocked/);
    assert.equal(h.writes.length, 0);
  }
});

test("exclusive and non-distribution grants cannot authorize a Loop publication", async () => {
  for (const candidate of [
    { ...grant, exclusivity: "EXCLUSIVE" },
    { ...grant, grant_type: "LANGUAGE" },
  ]) {
    const h = harness([candidate]);
    await assert.rejects(h.authorize({ context, data }), /Distribution Authorization Blocked/);
    assert.equal(h.writes.length, 0);
  }
});
