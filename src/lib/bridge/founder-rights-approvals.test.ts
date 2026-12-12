import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transpileModule, ModuleKind } from "typescript";
import { z } from "zod";

function loadPolicy() {
  const source = readFileSync(new URL("./founder-rights-approvals.ts", import.meta.url), "utf8");
  const builder = () => {
    const value = { middleware: () => value, validator: () => value, handler: () => value };
    return value;
  };
  const modules: Record<string, unknown> = {
    "@tanstack/react-start": { createServerFn: builder },
    zod: { z },
    "@/lib/auth/middleware": { authMiddleware: {} },
    "@/lib/db": { getSql: async () => { throw new Error("not used in policy tests"); } },
    "./session": { requireVerifiedActor: async () => { throw new Error("not used in policy tests"); } },
    "./rbac": { canReadTitle: () => true },
    "./titles": { loadTitle: async () => null },
  };
  const exports: Record<string, (...args: unknown[]) => unknown> = {};
  runInNewContext(
    transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS } }).outputText,
    {
      exports,
      require: (name: string) => {
        assert.ok(name in modules, name);
        return modules[name];
      },
      Date,
    },
  );
  return exports;
}

const evaluateFounderLegalScope = loadPolicy().evaluateFounderLegalScope as (
  title: object,
  grant: object,
  grants: object[],
  now?: number,
) => string[];
const title = {
  id: "pranayam-1947",
  name: "Pranayam 1947",
  language: "Telugu",
  ownerUserId: "founder-owner",
  ownerAccountType: "studio",
  ownerOrganizationId: "studio-org",
};

function grant(overrides: Record<string, unknown> = {}) {
  return {
    id: "grant-a",
    title_id: title.id,
    status: "DRAFT",
    territories: ["WORLDWIDE"],
    languages: ["Telugu"],
    media: ["CRAYONS_LOOP", "TVOD"],
    window_start: "2026-12-01T00:00:00.000Z",
    window_end: "2028-12-01T00:00:00.000Z",
    exclusivity: "NON_EXCLUSIVE",
    evidence: [{ commercialTerms: { rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "TVOD" } }],
    ...overrides,
  };
}

test("Founder Gate 2 is blocked when grant language conflicts with canonical title language", () => {
  const selected = grant({ languages: ["Malayalam"] });
  const blockers = evaluateFounderLegalScope(title, selected, [selected], Date.parse("2026-12-12T00:00:00.000Z"));
  assert.ok(blockers.some((item: string) => item.includes("canonical film language")));
});

test("Founder Gate 2 is blocked when competing draft grants contain different commercial terms", () => {
  const selected = grant();
  const conflicting = grant({
    id: "grant-b",
    evidence: [{ commercialTerms: { rightsOwnerSharePct: 79, distributorSharePct: 21, exploitationModel: "TVOD" } }],
  });
  const blockers = evaluateFounderLegalScope(title, selected, [selected, conflicting], Date.parse("2026-12-12T00:00:00.000Z"));
  assert.ok(blockers.some((item: string) => item.includes("Conflicting rights-grant records")));
});

test("Founder Gate 2 accepts a complete matching draft scope without activating it", () => {
  const selected = grant();
  assert.equal(evaluateFounderLegalScope(title, selected, [selected], Date.parse("2026-12-12T00:00:00.000Z")).length, 0);
  assert.equal(selected.status, "DRAFT");
});
