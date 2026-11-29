import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transpileModule, ModuleKind } from "typescript";
import { z } from "zod";
import * as rbac from "./rbac.ts";
import type { Actor } from "./rbac.ts";

const evidence = [{
  id: "00000000-0000-4000-8000-000000000001",
  title_id: "title-123",
  submitted_by: "creator",
  object_key: "bridge-legal-evidence/title-123/document-rights.pdf",
  expected_byte_size: 2048,
  document_type: "OWNERSHIP_AGREEMENT",
  file_name: "rights.pdf",
  content_type: "application/pdf",
  byte_size: 2048,
  status: "PENDING_UPLOAD",
  submitted_by: "creator",
  created_at: new Date("2026-11-29T00:00:00.000Z"),
  verified_at: new Date("2026-11-29T00:01:00.000Z"),
}];

function actor(userId: string, accountType: Actor["accountType"], internalRole: Actor["internalRole"] = null): Actor {
  return { userId, accountType, internalRole, emailVerified: true };
}

function harness() {
  const actors = new Map<string, Actor>();
  const queries: string[] = [];
  const sql = (async <T = Record<string, unknown>>(strings: TemplateStringsArray, ...values: unknown[]) => {
    let query = strings[0];
    values.forEach((_, index) => { query += `$${index + 1}${strings[index + 1]}`; });
    queries.push(query);
    if (/from bridge_legal_evidence_documents/i.test(query)) return evidence as T[];
    if (/update bridge_legal_evidence_documents/i.test(query)) return [evidence[0] as T];
    return [] as T[];
  }) as unknown as import("../db").Sql;
  sql.query = async <T = Record<string, unknown>>(query: string) => {
    queries.push(query);
    if (/from bridge_legal_evidence_documents/i.test(query)) return evidence as T[];
    return [] as T[];
  };
  sql.transaction = async <T>(fn: (tx: typeof sql) => Promise<T>) => fn(sql);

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
    "node:crypto": { randomUUID: () => "00000000-0000-4000-8000-000000000099" },
    "@/lib/auth/middleware": { authMiddleware: {} },
    "@/lib/db": { getSql: async () => sql },
    "./guards": { assertNotDevUser: () => undefined },
    "./session": {
      requireVerifiedActor: async (userId: string) => {
        const found = actors.get(userId);
        if (!found) throw new Error("Profile required");
        return found;
      },
    },
    "./rbac": rbac,
    "./titles": {
      loadTitle: async (titleId: string) => ({
        id: titleId,
        ownerUserId: "creator",
        ownerAccountType: "independent_creator",
        ownerOrganizationId: null,
        status: "DRAFT",
      }),
    },
    "./audit": { writeAudit: async () => undefined },
    "./oci-object-storage.server": {
      signUpload: async ({ key }: { key: string }) => ({ url: "https://private-upload.invalid", key, bucket: "private", method: "PUT" }),
      verifyObject: async () => ({ byteSize: 2048, contentType: "application/pdf", etag: "etag-1" }),
      signDownload: async ({ key }: { key: string }) => ({ url: "https://private-download.invalid", key, bucket: "private", method: "GET" }),
    },
  };
  const exports: Record<string, (...args: never[]) => Promise<unknown>> = {};
  const source = readFileSync(new URL("./legal-evidence.ts", import.meta.url), "utf8");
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
  return { exports, actors, queries };
}

test("Legal evidence review API rejects all non-legal roles before document queries", async () => {
  const h = harness();
  const roles = [
    ["Creator", actor("creator", "independent_creator"), false],
    ["Studio", actor("studio", "studio"), false],
    ["Buyer", actor("buyer", "buyer"), false],
    ["Investor", actor("investor", "investor"), false],
    ["QC Reviewer", actor("qc", "independent_creator", "qc_reviewer"), false],
    ["Finance", actor("finance", "independent_creator", "finance"), false],
    ["Legal Reviewer", actor("legal", "independent_creator", "legal_reviewer"), true],
    ["Admin", actor("admin", "independent_creator", "admin"), true],
    ["Super Admin", actor("super", "independent_creator", "super_admin"), true],
  ] as const;
  for (const [name, candidate, allowed] of roles) {
    h.actors.set(candidate.userId, candidate);
    const before = h.queries.length;
    const handler = h.exports.listLegalEvidenceForReview as (args: unknown) => Promise<unknown>;
    if (!allowed) {
      await assert.rejects(handler({ context: { userId: candidate.userId }, data: { titleId: "title-123" } }), /Forbidden/, name);
      assert.equal(h.queries.length, before, `${name} must be rejected before evidence query`);
    } else {
      const result = await handler({ context: { userId: candidate.userId }, data: { titleId: "title-123" } }) as { documents: unknown[]; events: unknown[] };
      assert.equal(result.documents.length, evidence.length, name);
      assert.equal(h.queries.length, before + 2, `${name} evidence and immutable event-history query count`);
      assert.equal(h.queries.some((query) => /from bridge_legal_evidence_events/i.test(query)), true, `${name} audit-history query`);
    }
  }
});

test("Creator owner status API returns only document type/status and excludes private evidence fields", async () => {
  const h = harness();
  const creator = actor("creator", "independent_creator");
  h.actors.set(creator.userId, creator);
  const handler = h.exports.getMyLegalEvidenceStatus as (args: unknown) => Promise<unknown>;
  const result = await handler({ context: { userId: "creator" }, data: { titleId: "title-123" } }) as {
    documents: Array<Record<string, unknown>>;
  };
  assert.equal(result.documents.length, evidence.length);
  assert.equal(result.documents[0].status, "PENDING_UPLOAD");
  assert.equal("object_key" in result.documents[0], false);
  assert.equal("reviewer_note" in result.documents[0], false);
  assert.equal("submitted_by" in result.documents[0], false);
});

test("Creator cannot inspect another owner's legal evidence status", async () => {
  const h = harness();
  h.actors.set("other", actor("other", "independent_creator"));
  const handler = h.exports.getMyLegalEvidenceStatus as (args: unknown) => Promise<unknown>;
  await assert.rejects(handler({ context: { userId: "other" }, data: { titleId: "title-123" } }), /Not found/);
  assert.equal(h.queries.length, 0);
});

test("Creator owner can request a private, exact-object evidence upload and confirm its metadata", async () => {
  const h = harness();
  h.actors.set("creator", actor("creator", "independent_creator"));
  const request = h.exports.requestLegalEvidenceUpload as (args: unknown) => Promise<unknown>;
  const signed = await request({
    context: { userId: "creator" },
    data: {
      titleId: "title-123",
      documentType: "OWNERSHIP_AGREEMENT",
      fileName: "rights agreement.pdf",
      contentType: "application/pdf",
      byteSize: 2048,
    },
  }) as { documentId: string; method: string; expiresIn: number; requiredContentType: string };
  assert.ok(signed.documentId);
  assert.equal(signed.method, "PUT");
  assert.equal(signed.expiresIn, 900);
  assert.equal(signed.requiredContentType, "application/pdf");
  assert.ok(h.queries.some((query) => /insert into bridge_legal_evidence_documents/i.test(query)));
  assert.ok(h.queries.some((query) => /insert into bridge_legal_evidence_events/i.test(query)));

  const confirm = h.exports.confirmLegalEvidenceUpload as (args: unknown) => Promise<unknown>;
  const result = await confirm({
    context: { userId: "creator" },
    data: { documentId: evidence[0].id },
  }) as { documentId: string; status: string };
  assert.equal(result.status, "UPLOAD_VERIFIED");
  assert.ok(h.queries.some((query) => /update bridge_legal_evidence_documents/i.test(query)));
});

test("Internal reviewer and other accounts cannot upload or confirm another user's evidence", async () => {
  const h = harness();
  const request = h.exports.requestLegalEvidenceUpload as (args: unknown) => Promise<unknown>;
  const input = {
    titleId: "title-123",
    documentType: "OWNERSHIP_AGREEMENT",
    fileName: "rights.pdf",
    contentType: "application/pdf",
    byteSize: 2048,
  };
  for (const candidate of [
    actor("legal", "independent_creator", "legal_reviewer"),
    actor("admin", "independent_creator", "admin"),
    actor("buyer", "buyer"),
    actor("investor", "investor"),
    actor("qc", "independent_creator", "qc_reviewer"),
    actor("finance", "independent_creator", "finance"),
  ]) {
    h.actors.set(candidate.userId, candidate);
    await assert.rejects(request({ context: { userId: candidate.userId }, data: input }), /Not found/);
  }
  const confirm = h.exports.confirmLegalEvidenceUpload as (args: unknown) => Promise<unknown>;
  h.actors.set("legal", actor("legal", "independent_creator", "legal_reviewer"));
  await assert.rejects(
    confirm({ context: { userId: "legal" }, data: { documentId: evidence[0].id } }),
    /Not found/,
  );
});
