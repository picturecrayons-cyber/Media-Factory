import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transpileModule, ModuleKind } from "typescript";
import { z } from "zod";
import * as rbac from "./rbac.ts";
import type { Actor } from "./rbac.ts";
import * as policy from "./workflow-policy.ts";
import * as assetRoles from "./asset-roles.ts";
import type { Sql } from "../db";

const studioOrg = "11111111-1111-4111-8111-111111111111";
const grant = {
  id: "grant-1",
  status: "VALID",
  territories: ["WORLDWIDE"],
  languages: ["Malayalam"],
  window_start: new Date("2026-01-01T00:00:00.000Z"),
  window_end: new Date("2099-01-01T00:00:00.000Z"),
  exclusivity: "NON_EXCLUSIVE",
  evidence: [{ agreementReference: "PRIVATE-AGREEMENT", ownershipReference: "PRIVATE-OWNERSHIP" }],
};
const qcCase = {
  status: "PASSED",
  reviewed_at: new Date("2026-11-29T00:00:00.000Z"),
  reviewer_findings: [{ note: "PRIVATE QC FINDING", masterKey: "sealed/master", posterKey: "sealed/poster" }],
};
const legalCase = {
  status: "APPROVED",
  reviewed_at: new Date("2026-11-29T00:00:00.000Z"),
};

function actor(userId: string, accountType: Actor["accountType"], internalRole: Actor["internalRole"] = null, organizationId: string | null = null): Actor {
  return { userId, accountType, internalRole, organizationId, emailVerified: true };
}

function buildWorkflowHandler() {
  const actors = new Map<string, Actor>();
  const queries: string[] = [];
  const sql = (async <T = Record<string, unknown>>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<T[]> => {
    let query = strings[0];
    values.forEach((_, index) => {
      query += `$${index + 1}${strings[index + 1]}`;
    });
    queries.push(query);
    if (/from bridge_rights_grants/i.test(query)) return [grant as T];
    if (/from bridge_qc_cases/i.test(query) && /reviewer_findings/i.test(query)) return [qcCase as T];
    if (/from bridge_qc_cases/i.test(query)) return [{ status: qcCase.status } as T];
    if (/from bridge_legal_cases/i.test(query)) return [legalCase as T];
    return [];
  }) as unknown as Sql;
  sql.query = async <T = Record<string, unknown>>(query: string): Promise<T[]> => {
    queries.push(query);
    return [];
  };
  sql.transaction = async <T>(fn: (tx: Sql) => Promise<T>) => fn(sql);

  const builder = () => {
    const chain = {
      middleware: () => chain,
      validator: () => chain,
      handler: (fn: unknown) => fn,
    };
    return chain;
  };
  const modules: Record<string, unknown> = {
    "@tanstack/react-start": { createServerFn: builder },
    zod: { z },
    "@/lib/auth/middleware": { authMiddleware: {} },
    "@/lib/db": { getSql: async () => sql },
    "./session": {
      requireVerifiedActor: async (userId: string) => {
        const found = actors.get(userId);
        if (!found) throw new Error("Profile required");
        return found;
      },
    },
    "./rbac": rbac,
    "./titles": {
      loadTitle: async (titleId: string) => {
        const isStudioTitle = titleId === "studio-title";
        return {
          id: titleId,
          ownerUserId: isStudioTitle ? "studio-user" : "creator-user",
          ownerAccountType: isStudioTitle ? "studio" : "independent_creator",
          ownerOrganizationId: isStudioTitle ? studioOrg : null,
          status: "LIVE_FOR_BUYERS",
        };
      },
    },
    "./workflow-policy": policy,
    "./env": { bridgeEnv: { razorpayKeyId: () => null, razorpayKeySecret: () => null } },
    "./asset-roles": assetRoles,
  };
  const exports: Record<string, unknown> = {};
  const source = readFileSync(new URL("./workflow.ts", import.meta.url), "utf8");
  runInNewContext(
    transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS } }).outputText,
    {
      exports,
      Date,
      console,
      require: (name: string) => {
        assert.ok(name in modules, name);
        return modules[name];
      },
    },
  );
  return {
    handler: exports.getTitleWorkflow as (args: { context: { userId: string }; data: { titleId: string } }) => Promise<unknown>,
    revenueHandler: exports.getTitleRevenue as (args: { context: { userId: string }; data: { titleId: string } }) => Promise<unknown>,
    actors,
    queries,
  };
}

test("workflow GET API isolates legal evidence and QC findings across all seven non-super-admin roles", async () => {
  const f = buildWorkflowHandler();
  const creator = actor("creator-user", "independent_creator");
  const studio = actor("studio-user", "studio", null, studioOrg);
  const unrelatedCreator = actor("unrelated-creator", "independent_creator");
  const otherOrganizationStudio = actor("other-org-studio", "studio", null, "22222222-2222-4222-8222-222222222222");
  const buyer = actor("buyer-user", "buyer");
  const investor = actor("investor-user", "investor");
  const admin = actor("admin-user", "independent_creator", "admin");
  const legal = actor("legal-user", "independent_creator", "legal_reviewer");
  const qc = actor("qc-user", "independent_creator", "qc_reviewer");
  const viewer = actor("viewer-user", "independent_creator", "viewer");
  const superAdmin = actor("super-user", "independent_creator", "super_admin");

  const roles = [
    { name: "Creator", actor: creator, titleId: "creator-title", legal: false, qc: false, denied: false },
    { name: "Studio", actor: studio, titleId: "studio-title", legal: false, qc: false, denied: false },
    { name: "Unrelated Creator", actor: unrelatedCreator, titleId: "creator-title", legal: false, qc: false, denied: true },
    { name: "Other-organization Studio", actor: otherOrganizationStudio, titleId: "studio-title", legal: false, qc: false, denied: true },
    { name: "Buyer", actor: buyer, titleId: "creator-title", legal: false, qc: false, denied: true },
    { name: "Investor", actor: investor, titleId: "creator-title", legal: false, qc: false, denied: true },
    { name: "Admin", actor: admin, titleId: "creator-title", legal: true, qc: true, denied: false },
    { name: "Legal Reviewer", actor: legal, titleId: "creator-title", legal: true, qc: false, denied: false },
    { name: "QC Reviewer", actor: qc, titleId: "creator-title", legal: false, qc: true, denied: false },
    { name: "Viewer", actor: viewer, titleId: "creator-title", legal: false, qc: false, denied: false },
    { name: "Super Admin", actor: superAdmin, titleId: "creator-title", legal: true, qc: true, denied: false },
  ] as const;

  for (const role of roles) {
    f.actors.set(role.actor.userId, role.actor);
    const start = f.queries.length;
    if (role.denied) {
      await assert.rejects(
        f.handler({ context: { userId: role.actor.userId }, data: { titleId: role.titleId } }),
        /Not found/,
        role.name,
      );
      assert.equal(f.queries.length, start, `${role.name} must be denied before workflow data queries`);
      continue;
    }

    const result = await f.handler({
      context: { userId: role.actor.userId },
      data: { titleId: role.titleId },
    }) as {
      grants: Array<{ evidence: Array<{ agreementReference?: string }> }>;
      qc: { status: string; reviewer_findings: Array<{ note: string }>; reviewed_at?: string } | null;
      legal: { status: string } | null;
    };
    const statements = f.queries.slice(start);
    assert.equal(result.grants.length > 0, role.legal, `${role.name} legal grant visibility`);
    assert.equal(Boolean(result.legal), role.legal, `${role.name} legal case visibility`);
    assert.equal(Boolean(result.qc?.reviewer_findings.length), role.qc, `${role.name} QC findings visibility`);
    assert.equal(
      statements.some((query) => /select .*evidence from bridge_rights_grants/i.test(query)),
      role.legal,
      `${role.name} legal evidence query scope`,
    );
    assert.equal(
      statements.some((query) => /reviewer_findings/i.test(query)),
      role.qc,
      `${role.name} QC findings query scope`,
    );
    assert.equal(
      statements.some((query) => /from bridge_legal_cases/i.test(query)),
      role.legal,
      `${role.name} legal case query scope`,
    );
    if (!role.qc) {
      assert.equal((result.qc?.reviewer_findings ?? []).length, 0);
      assert.equal(result.qc?.reviewed_at, undefined);
    }
  }

  // Admin can inspect internal evidence, but its role does not grant review actions.
  assert.equal(rbac.hasPermission(admin, "title.rights_review"), false);
  assert.equal(rbac.hasPermission(admin, "title.qc_review"), false);
});


test("title revenue direct server API denies unrelated Creator/Studio/Buyer accounts before querying finance data", async () => {
  const f = buildWorkflowHandler();
  const owner = actor("creator-user", "independent_creator");
  const unrelatedCreator = actor("unrelated-creator", "independent_creator");
  const studioOwner = actor("studio-user", "studio", null, studioOrg);
  const sameOrganizationStudioMember = actor("studio-member", "studio", null, studioOrg);
  const otherOrganizationStudioMember = actor("studio-other", "studio", null, "22222222-2222-4222-8222-222222222222");
  const buyer = actor("buyer-user", "buyer");
  const finance = actor("finance-user", "independent_creator", "finance");
  const viewer = actor("viewer-user", "independent_creator", "viewer");

  for (const value of [owner, unrelatedCreator, studioOwner, sameOrganizationStudioMember, otherOrganizationStudioMember, buyer, finance, viewer]) {
    f.actors.set(value.userId, value);
  }

  const allowed = [
    [owner, "creator-title"],
    [studioOwner, "studio-title"],
    [sameOrganizationStudioMember, "studio-title"],
    [finance, "creator-title"],
  ] as const;
  for (const [value, titleId] of allowed) {
    const start = f.queries.length;
    const result = await f.revenueHandler({ context: { userId: value.userId }, data: { titleId } }) as {
      ledgerEntries: unknown[];
      titleSettlements: unknown[];
      statementStatus: string;
    };
    assert.equal(result.ledgerEntries.length, 0);
    assert.equal(result.titleSettlements.length, 0);
    assert.equal(result.statementStatus, "NO_VERIFIED_LEDGER_ENTRIES");
    assert.ok(f.queries.slice(start).some((query) => /from public\.bridge_financial_ledger/i.test(query)));
    assert.ok(f.queries.slice(start).some((query) => /from public\.bridge_title_settlements/i.test(query)));
  }

  const denied = [
    [unrelatedCreator, "creator-title"],
    [otherOrganizationStudioMember, "studio-title"],
    [buyer, "creator-title"],
    [viewer, "creator-title"],
  ] as const;
  for (const [value, titleId] of denied) {
    const start = f.queries.length;
    await assert.rejects(
      f.revenueHandler({ context: { userId: value.userId }, data: { titleId } }),
      /Forbidden/,
      value.userId,
    );
    assert.equal(f.queries.length, start, "unauthorized direct API request must be denied before finance queries");
  }
});
