import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transpileModule, ModuleKind } from "typescript";
import { z } from "zod";
import * as rbac from "./rbac.ts";

function buildHandlers() {
  type TestActor = { userId: string; accountType: "buyer" | "independent_creator"; internalRole: "admin" | null; emailVerified: boolean };
  const actors = new Map<string, TestActor>();
  const queries: string[] = [];
  let recentCount = 0;
  let titleAvailable = true;
  const sql: any = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    let query = strings[0];
    values.forEach((_, index) => { query += `$${index + 1}${strings[index + 1]}`; });
    queries.push(query);
    if (/select name from public\.bridge_titles/i.test(query)) return titleAvailable ? [{ name: "Published Film" }] : [];
    if (/select count\(\*\)::int as count/i.test(query)) return [{ count: recentCount }];
    if (/insert into public\.bridge_buyer_inquiries/i.test(query)) return [{ id: "11111111-1111-4111-8111-111111111111", status: "NEW", created_at: new Date("2026-12-04T06:00:00.000Z") }];
    if (/update public\.bridge_buyer_inquiries/i.test(query)) return [{ id: "11111111-1111-4111-8111-111111111111", status: "RESPONDED" }];
    return [];
  };
  sql.transaction = async (fn: (tx: typeof sql) => Promise<unknown>) => fn(sql);
  const builder = () => {
    let schema: { parse: (input: unknown) => any } | undefined;
    const chain = {
      middleware: () => chain,
      validator: (value: any) => { schema = value; return chain; },
      handler: (fn: any) => async (args: any) => fn({ ...args, data: schema ? schema.parse(args.data ?? {}) : args.data }),
    };
    return chain;
  };
  const modules: Record<string, any> = {
    "@tanstack/react-start": { createServerFn: builder },
    zod: { z },
    "@/lib/auth/middleware": { authMiddleware: {} },
    "@/lib/db": { getSql: async () => sql },
    "./session": { requireVerifiedActor: async (userId: string) => { const found = actors.get(userId); if (!found) throw new Error("Profile required"); return found; } },
    "./rbac": rbac,
  };
  const exports: Record<string, any> = {};
  const source = readFileSync(new URL("./buyer-inquiries.ts", import.meta.url), "utf8");
  runInNewContext(transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS } }).outputText, {
    exports, Date, JSON,
    require: (name: string) => { assert.ok(name in modules, name); return modules[name]; },
  });
  return {
    submit: exports.submitBuyerInquiry,
    list: exports.listBuyerInquiries,
    update: exports.updateBuyerInquiryStatus,
    actors, queries,
    setRecentCount: (value: number) => { recentCount = value; },
    setTitleAvailable: (value: boolean) => { titleAvailable = value; },
  };
}

const buyer = { userId: "buyer-a", accountType: "buyer", internalRole: null, emailVerified: true } as const;
const creator = { userId: "creator-a", accountType: "independent_creator", internalRole: null, emailVerified: true } as const;
const admin = { userId: "admin-a", accountType: "independent_creator", internalRole: "admin", emailVerified: true } as const;
const baseData = { titleId: null, requestType: "CATALOGUE_INFORMATION", contactName: "Buyer Contact", contactEmail: "buyer@example.com", organizationName: "Buyer Co", message: "Please share the current catalogue and licensing process.", contactConsent: true };

test("Buyer inquiry direct API requires a verified external Buyer and affirmative consent", async () => {
  const f = buildHandlers();
  f.actors.set(buyer.userId, buyer);
  f.actors.set(creator.userId, creator);
  await assert.rejects(f.submit({ context: { userId: creator.userId }, data: baseData }), /Buyer account required/);
  await assert.rejects(f.submit({ context: { userId: buyer.userId }, data: { ...baseData, contactConsent: false } }), /Invalid input|expected true/i);
  assert.equal(f.queries.length, 0, "rejected roles and missing consent must not reach the database");
});

test("Buyer enquiry stores explicit consent and is rate-limited", async () => {
  const f = buildHandlers();
  f.actors.set(buyer.userId, buyer);
  const result = await f.submit({ context: { userId: buyer.userId }, data: baseData });
  assert.equal(result.status, "NEW");
  assert.ok(f.queries.some((query) => /contact_consent,consent_version,consent_at/i.test(query)));
  assert.ok(f.queries.some((query) => /buyer\.inquiry\.submitted/i.test(query)));
  f.queries.length = 0;
  f.setRecentCount(5);
  await assert.rejects(f.submit({ context: { userId: buyer.userId }, data: baseData }), /Inquiry limit reached/);
  assert.equal(f.queries.some((query) => /insert into public\.bridge_buyer_inquiries/i.test(query)), false);
});

test("Private screener requests require a currently Buyer-visible title", async () => {
  const f = buildHandlers();
  f.actors.set(buyer.userId, buyer);
  await assert.rejects(f.submit({ context: { userId: buyer.userId }, data: { ...baseData, requestType: "PRIVATE_SCREENER" } }), /Select a published title/);
  f.setTitleAvailable(false);
  await assert.rejects(f.submit({ context: { userId: buyer.userId }, data: { ...baseData, titleId: "published-title-1", requestType: "PRIVATE_SCREENER" } }), /not currently available/);
  assert.equal(f.queries.some((query) => /insert into public\.bridge_buyer_inquiries/i.test(query)), false);
});

test("Buyer enquiry review and status API is restricted to Admin roles", async () => {
  const f = buildHandlers();
  f.actors.set(buyer.userId, buyer);
  f.actors.set(admin.userId, admin);
  await assert.rejects(f.list({ context: { userId: buyer.userId }, data: {} }), /Forbidden/);
  await assert.rejects(f.update({ context: { userId: buyer.userId }, data: { inquiryId: "11111111-1111-4111-8111-111111111111", status: "RESPONDED" } }), /Forbidden/);
  assert.equal(f.queries.length, 0);
  const updated = await f.update({ context: { userId: admin.userId }, data: { inquiryId: "11111111-1111-4111-8111-111111111111", status: "RESPONDED" } });
  assert.equal(updated.status, "RESPONDED");
});
