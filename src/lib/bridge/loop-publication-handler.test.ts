import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transpileModule, ModuleKind } from "typescript";
import { z } from "zod";
import * as rights from "./rights-coverage.ts";
import * as readiness from "./loop-publication-readiness.ts";

function loadReadinessHandler(overrides: Record<string, unknown> = {}) {
  const queries: string[] = [];
  const grant = {
    id: "grant-1",
    title_id: "title-1",
    status: "VALID",
    territories: ["WORLDWIDE"],
    languages: ["Malayalam"],
    media: ["OTT", "TVOD"],
    window_start: "2026-01-01T00:00:00.000Z",
    window_end: "2027-12-31T23:59:59.000Z",
    exclusivity: "NON_EXCLUSIVE",
    evidence: [{
      commercialTerms: {
        rightsOwnerSharePct: 80,
        distributorSharePct: 20,
        exploitationModel: "TVOD",
        agreementVersion: "film-tvod-v1",
      },
    }],
  };
  const row = {
    id: "title-1",
    slug: "film",
    name: "Film",
    status: "LICENSED",
    language: "Malayalam",
    master_key: "oci/master",
    poster_key: "oci/poster",
    synopsis: "Complete synopsis.",
    year: 2024,
    runtime_minutes: 106,
    content_type: "Film",
    loop_title_id: null,
    authorization_status: null,
    window_start: null,
    window_end: null,
    territories: null,
    languages: null,
    exploitation_models: null,
    loop_bridge_title_id: null,
    loop_title_name: null,
    loop_status: null,
    listed: null,
    published: null,
    playback_path: null,
    qc_approved: true,
    legal_grant_ids: ["grant-1"],
    ott_preparation_status: "READY",
    packaging_status: "COMPLETE",
    curation_status: "APPROVED",
    delivery_status: "READY",
    active_title_license_id: "license-1",
    license_rights_grant_id: "grant-1",
    license_effective_at: grant.window_start,
    license_expires_at: grant.window_end,
    license_agreement_version: "film-tvod-v1",
    license_rights_owner_share_percent: 80,
    license_distributor_share_percent: 20,
    ...overrides,
  };
  const sql = async (strings: TemplateStringsArray) => {
    const query = strings.join("?");
    queries.push(query);
    if (query.includes("from bridge_titles b")) return [row];
    if (query.includes("from bridge_rights_grants where status = 'VALID'")) return [grant];
    if (query.includes("from loop_titles l")) return [];
    return [];
  };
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
    "@/lib/bridge/loop-lanes": { loopStageType: () => "Film" },
    "./rbac": { assertPermission: () => {} },
    "./session": { requireVerifiedActor: async () => ({ userId: "reviewed-operator" }) },
    "./guards": { assertNotDevUser: () => {} },
    "./audit": { writeAudit: async () => {} },
    "./rights-coverage": rights,
    "./loop-publication-readiness": readiness,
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
  return { list: exports.listLoopPublicationReadiness, queries };
}

test("actual Bridge readiness handler queues a fully approved title before publication exists", async () => {
  const h = loadReadinessHandler();
  const result = await h.list({ context: { userId: "reviewed-operator" } }) as {
    titles: Array<{ ready: boolean; blockers: string[]; publication: unknown }>;
  };
  assert.equal(result.titles.length, 1);
  assert.equal(result.titles[0].ready, true);
  assert.deepEqual(result.titles[0].blockers, []);
  assert.equal(result.titles[0].publication, null);

  const titleQuery = h.queries.find((query) => query.includes("from bridge_titles b"));
  assert.ok(titleQuery);
  assert.match(titleQuery, /left join lateral/);
  assert.match(titleQuery, /from bridge_title_licenses tl/);
  assert.match(titleQuery, /tl.owner_accepted_at is not null/);
  assert.match(titleQuery, /tl.owner_user_id=b.owner_user_id/);
  assert.match(titleQuery, /tl.owner_accepted_by=tl.owner_user_id/);
  assert.match(titleQuery, /tl.approved_by is not null/);
  assert.match(titleQuery, /tl.revoked_at is null/);
  assert.match(titleQuery, /er.decision='ACCEPTED_AS_EVIDENCE'/);
  assert.match(titleQuery, /OWNERSHIP_CHAIN_OF_TITLE/);
  assert.equal(titleQuery.split("upper(er.reviewer_role) in ('LEGAL_REVIEWER','SUPER_ADMIN')").length - 1, 2);
  assert.match(titleQuery, /rg.status='VALID'/);
  assert.match(titleQuery, /rg.window_start=tl.effective_at/);
  assert.match(titleQuery, /rg.window_end=tl.expires_at/);
  assert.match(titleQuery, /q.status='PASSED'/);
  assert.match(titleQuery, /q.reviewer_findings->0->>'masterKey'=b.master_key/);
  assert.match(titleQuery, /q.reviewer_findings->0->>'posterKey'=b.poster_key/);
  assert.doesNotMatch(titleQuery, /active_license[\s\S]{0,1800}p\.window_start/);
});

test("actual Bridge readiness handler does not queue when Legal approval lacks the exact grant reference", async () => {
  const h = loadReadinessHandler({ legal_grant_ids: [] });
  const result = await h.list({ context: { userId: "reviewed-operator" } }) as {
    titles: Array<{ ready: boolean; blockers: string[] }>;
  };
  assert.equal(result.titles[0].ready, false);
  assert.ok(result.titles[0].blockers.some((reason) => reason.includes("exact rights grant")));
});
