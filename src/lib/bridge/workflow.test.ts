import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transpileModule, ModuleKind } from "typescript";
import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import * as policy from "./workflow-policy.ts";
import * as rbac from "./rbac.ts";
import * as assetRoles from "./asset-roles.ts";
import * as rightsTemplate from "./rights-template.ts";
import { requireActiveTitleLegalReviewerAssignment } from "./reviewer-assignment-policy.ts";
import { submitTitleForQc } from "./title-submission.ts";
import type { Sql } from "../db";

type TestDb = {
  exec(text: string): Promise<unknown>;
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: T[] }>;
  transaction<T>(fn: (tx: Pick<TestDb, "query">) => Promise<T>): Promise<T>;
  close(): Promise<void>;
};
async function testDatabase(): Promise<{ db: TestDb; schema: string }> {
  const binding = process.env.BRIDGE_WORKFLOW_TEST_DATABASE_URL;
  if (!binding) return { db: new PGlite(), schema: "public" };
  // Static credentials for the disposable CI service only. Never use production bindings.
  const expected = "postgres://workflow_test:workflow_test@127.0.0.1:5432/bridge_workflow_test";
  if (binding !== expected || process.env.CI !== "true")
    throw new Error("Refusing non-ephemeral workflow test database");
  const schema = "workflow_" + randomUUID().replaceAll("-", "");
  const pool = new Pool({
    connectionString: binding,
    max: 4,
    connectionTimeoutMillis: 5000,
    options: `-c search_path=${schema} -c statement_timeout=10000 -c lock_timeout=5000`,
  });
  await pool.query(`create schema ${schema}`);
  const db: TestDb = {
    exec: async (text) => pool.query(text),
    query: async <T>(text: string, params?: unknown[]) => ({
      rows: (await pool.query(text, params)).rows as T[],
    }),
    transaction: async <T>(fn: (tx: Pick<TestDb, "query">) => Promise<T>) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const tx: TestDb = {
          ...db,
          exec: async (text) => client.query(text),
          query: async <R>(text: string, params?: unknown[]) => ({
            rows: (await client.query(text, params)).rows as R[],
          }),
        };
        const result = await fn(tx);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
    close: async () => {
      try {
        await pool.query(`drop schema ${schema} cascade`);
      } finally {
        await pool.end();
      }
    },
  };
  return { db, schema };
}
async function fixture() {
  const { db, schema } = await testDatabase();
  try {
    await db.exec(`create table bridge_titles(
      id text primary key,
      owner_user_id text,
      owner_account_type text not null default 'independent_creator',
      owner_organization_id uuid,
      status text,
      master_key text,
      poster_key text,
      updated_at timestamptz
    );
    create table bridge_assets(id text,title_id text,kind text,s3_key text,byte_size bigint);
    create table bridge_title_events(title_id text,from_status text,to_status text,actor_user_id text,note text);
    create table bridge_audit_logs(actor_user_id text,action text,entity_type text,entity_id text,metadata text);
    create table bridge_title_licenses(
      title_id text, rights_grant_id uuid, owner_user_id text, status text,
      owner_accepted_at timestamptz, owner_accepted_by text, agreement_document_id text,
      agreement_version text, effective_at timestamptz, expires_at timestamptz, created_by text
    );
    create table bridge_title_document_links(
      id text primary key, title_id text not null, document_id text not null,
      evidence_type text not null, linked_by text not null, created_at timestamptz not null default now()
    );
    create table bridge_creator_documents(
      id text primary key, owner_user_id text not null, owner_account_type text not null,
      owner_organization_id text, document_type text not null, file_name text not null,
      content_type text not null, byte_size bigint, storage_key text not null,
      status text not null default 'PENDING_UPLOAD', created_by text not null,
      verified_at timestamptz, revoked_at timestamptz, created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(), checksum_sha256 text
    );
    create table bridge_legal_evidence_reviews(
      title_id text not null, source_kind text not null, document_id text not null,
      decision text not null, reason text not null, reviewer_user_id text not null,
      reviewed_at timestamptz not null default now(), created_at timestamptz not null default now(),
      reviewer_role text not null default 'LEGAL'
    );
    create table bridge_title_legal_reviewer_assignments(
      id text primary key, title_id text not null, reviewer_user_id text not null,
      assigned_by text not null, reason text not null, status text not null default 'ACTIVE',
      assigned_at timestamptz not null default now(), revoked_at timestamptz,
      revoked_by text, revoke_reason text, created_at timestamptz not null default now(),
      reviewer_role text not null default 'LEGAL'
    );`);
    await db.exec(
      readFileSync(
        new URL("../../../migrations/0010_bridge_prd_phase1.sql", import.meta.url),
        "utf8",
      ).replaceAll("public.", `${schema}.`),
    );
    await db.exec(
      readFileSync(
        new URL("../../../supabase/migrations/20261210110000_bridge_general_rights_electronic_acceptance_and_waterfall.sql", import.meta.url),
        "utf8",
      ).replaceAll("public.", `${schema}.`),
    );
    await db.exec(`insert into bridge_titles(id,owner_user_id,status,master_key,poster_key,updated_at)
      values('title-123','owner','QC_REVIEW','sealed/master','sealed/poster',now());
    insert into bridge_assets values
      ('master','title-123','master','sealed/master',100),
      ('legacy-poster','title-123','poster','older/unreferenced-poster',100),
      ('poster-vertical','title-123','poster_vertical','sealed/poster',100);`);
    function adapter(query: (text: string, params?: unknown[]) => Promise<{ rows: unknown[] }>) {
      const sql = (async (strings: TemplateStringsArray, ...params: unknown[]) => {
        let text = strings[0];
        params.forEach((_, i) => {
          text += `$${i + 1}${strings[i + 1]}`;
        });
        return (await query(text, params)).rows;
      }) as Sql;
      sql.query = async (text, params) => (await query(text, params)).rows as never;
      sql.transaction = (fn) =>
        db.transaction((tx) => fn(adapter((text, params) => tx.query(text, params))));
      return sql;
    }
    const sql = adapter((text, params) => db.query(text, params));
    const builder = () => {
      const b = { middleware: () => b, validator: () => b, handler: (fn: unknown) => fn };
      return b;
    };
    const modules: Record<string, unknown> = {
      "@tanstack/react-start": { createServerFn: builder },
      zod: { z },
      "@/lib/auth/middleware": { authMiddleware: {} },
      "@/lib/db": { getSql: async () => sql },
      "./session": {},
      "./rbac": rbac,
      "./asset-roles": assetRoles,
      "./titles": {},
    "./env": {bridgeEnv:{}},
      "./workflow-policy": policy,
      "./rights-template": rightsTemplate,
      "./reviewer-assignment-policy": { requireActiveTitleLegalReviewerAssignment },
    };
    const exports: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
    const source = readFileSync(new URL("./workflow.ts", import.meta.url), "utf8");
    runInNewContext(
      transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS } }).outputText,
      {
        exports,
        Date,
        require: (name: string) => {
          assert.ok(name in modules, name);
          return modules[name];
        },
      },
    );
    return { db, sql, save: exports.saveLoopLicense, review: exports.reviewWorkflow };
  } catch (error) {
    await db.close();
    throw error;
  }
}
async function satisfyLegalGates(f: Awaited<ReturnType<typeof fixture>>, grantId: string) {
  await f.sql.query(`insert into bridge_creator_documents(
    id, owner_user_id, owner_account_type, document_type, file_name, content_type,
    byte_size, storage_key, status, created_by, verified_at
  ) values
    ('agreement-doc','owner','independent_creator','DISTRIBUTION_AGREEMENT','executed-agreement.pdf',
     'application/pdf',1024,'testing/agreement.pdf','VERIFIED','owner',now()),
    ('ownership-doc','owner','independent_creator','OWNERSHIP_CHAIN_OF_TITLE','chain-of-title.pdf',
     'application/pdf',1024,'testing/ownership.pdf','VERIFIED','owner',now())`);
  await f.sql.query(`insert into bridge_title_licenses(
    title_id,rights_grant_id,owner_user_id,status,owner_accepted_at,owner_accepted_by,
    agreement_document_id,agreement_version,effective_at,expires_at,created_by,
    owner_acceptance_method,owner_acceptance_terms_version,owner_acceptance_terms_hash
  ) values (
    'title-123',$1,'owner','OWNER_ACCEPTED',now(),'owner','agreement-doc','general-rights-v1',
    '2026-01-01T00:00:00.000Z','2031-01-01T00:00:00.000Z','admin',
    'BRIDGE_ELECTRONIC_CLICK','general-rights-v1',repeat('a',64)
  )`, [grantId]);
  await f.sql.query(`insert into bridge_title_document_links(id,title_id,document_id,evidence_type,linked_by)
    values ('ownership-link','title-123','ownership-doc','OWNERSHIP_CHAIN_OF_TITLE','owner')`);
  await f.sql.query(`insert into bridge_legal_evidence_reviews(
    title_id,source_kind,document_id,decision,reason,reviewer_user_id,reviewer_role
  ) values
    ('title-123','creator_document','agreement-doc','ACCEPTED_AS_EVIDENCE','Executed agreement inspected','legal','LEGAL'),
    ('title-123','creator_document','ownership-doc','ACCEPTED_AS_EVIDENCE','Ownership chain inspected','legal','LEGAL')`);
}

async function assignLegalReviewer(f: Awaited<ReturnType<typeof fixture>>, reviewerUserId = "legal") {
  await f.sql.query(`insert into bridge_title_legal_reviewer_assignments
    (id,title_id,reviewer_user_id,assigned_by,reason,status,reviewer_role)
    values ($1,'title-123',$2,'admin',$3,'ACTIVE','LEGAL')`, [
      "assignment-" + reviewerUserId,
      reviewerUserId,
      "Assigned for independent title rights review",
    ]);
}

const owner = {
  userId: "owner",
  emailVerified: true,
  accountType: "independent_creator" as const,
  internalRole: null,
};
const admin = { ...owner, userId: "admin", internalRole: "admin" as const };
const qc = { ...owner, userId: "qc", internalRole: "qc_reviewer" as const };
const legal = { ...owner, userId: "legal", internalRole: "legal_reviewer" as const };
const license = {
  titleId: "title-123",
  territories: ["WORLDWIDE"],
  languages: ["Malayalam"],
  windowStart: "2026-01-01T00:00:00.000Z",
  windowEnd: "2031-01-01T00:00:00.000Z",
  exclusivity: "NON_EXCLUSIVE",
  agreementReference: "agreement-123",
  ownershipReference: "ownership-123",
  rightsOwnerSharePct: 50,
  bridgePoolSharePct: 50,
  bridgeShareOfBridgePoolPct: 80,
  loopShareOfBridgePoolPct: 20,
  exploitationModel: "SVOD + TVOD",
  netReceiptsDefinition: "Gross receipts less applicable taxes, refunds, chargebacks and payment processing fees.",
  agreementVersion: "general-rights-v1",
};

test("real SQL services persist QC, independently approved license, lifecycle and audit", async () => {
  const f = await fixture();
  try {
    const saved = (await f.sql.transaction((tx) => f.save(tx, admin, license))) as {
      grantId: string;
    };
    await f.sql.transaction((tx) =>
      f.review(tx, qc, {
        titleId: "title-123",
        stage: "QC",
        decision: "APPROVE",
        note: "Playback and codec checked",
      }),
    );
    await satisfyLegalGates(f, saved.grantId);
    await assignLegalReviewer(f);
    await f.sql.transaction((tx) =>
      f.review(tx, legal, {
        titleId: "title-123",
        stage: "LEGAL",
        decision: "APPROVE",
        note: "Ownership and agreement verified",
        grantId: saved.grantId,
      }),
    );
    assert.equal(
      (await f.sql.query<{ status: string }>("select status from bridge_titles"))[0].status,
      "LICENSING_READY",
    );
    assert.equal(
      (await f.sql.query<{ status: string }>("select status from bridge_rights_grants"))[0].status,
      "VALID",
    );
    assert.equal((await f.sql.query("select * from bridge_audit_logs")).length, 3);
  } finally {
    await f.db.close();
  }
});
test("unauthorized review and unverified current assets cannot clear QC", async () => {
  const f = await fixture();
  try {
    const data = {
      titleId: "title-123",
      stage: "QC",
      decision: "APPROVE",
      note: "Review findings",
    };
    await assert.rejects(
      f.sql.transaction((tx) => f.review(tx, owner, data)),
      /Forbidden/,
    );
    await f.sql.query("update bridge_assets set byte_size=null where kind='master'");
    await assert.rejects(
      f.sql.transaction((tx) => f.review(tx, qc, data)),
      /Verified/,
    );
    assert.equal((await f.sql.query("select * from bridge_qc_cases")).length, 0);
  } finally {
    await f.db.close();
  }
});
test("a stale artwork pointer cannot clear QC even when a verified vertical poster exists", async () => {
  const f = await fixture();
  try {
    await f.sql.query("update bridge_titles set poster_key='old/sealed/poster'");
    await assert.rejects(
      f.sql.transaction((tx) =>
        f.review(tx, qc, {
          titleId: "title-123",
          stage: "QC",
          decision: "APPROVE",
          note: "Check current artwork pointer",
        }),
      ),
      /Verified/,
    );
    assert.equal((await f.sql.query("select * from bridge_qc_cases")).length, 0);
  } finally {
    await f.db.close();
  }
});

test("an audit failure rolls back review records and lifecycle", async () => {
  const f = await fixture();
  try {
    await f.sql.query("drop table bridge_audit_logs");
    await assert.rejects(
      f.sql.transaction((tx) =>
        f.review(tx, qc, {
          titleId: "title-123",
          stage: "QC",
          decision: "APPROVE",
          note: "Real review findings",
        }),
      ),
    );
    assert.equal(
      (await f.sql.query<{ status: string }>("select status from bridge_titles"))[0].status,
      "QC_REVIEW",
    );
    assert.equal((await f.sql.query("select * from bridge_qc_cases")).length, 0);
  } finally {
    await f.db.close();
  }
});
test("license constraints reject unsupported territory, bad window and invalid share totals", () => {
  assert.equal(policy.loopLicenseInput.safeParse(license).success, true);
  const waterfall = policy.loopLicenseInput.parse(license);
  assert.equal(waterfall.rightsOwnerSharePct, 50);
  assert.equal(waterfall.bridgePoolSharePct, 50);
  assert.equal(waterfall.bridgeShareOfBridgePoolPct, 80);
  assert.equal(waterfall.loopShareOfBridgePoolPct, 20);
  assert.equal(waterfall.bridgePoolSharePct * waterfall.bridgeShareOfBridgePoolPct / 100, 40);
  assert.equal(waterfall.bridgePoolSharePct * waterfall.loopShareOfBridgePoolPct / 100, 10);
  for (const data of [
    { ...license, territories: ["IN"] },
    { ...license, windowEnd: license.windowStart },
    { ...license, bridgePoolSharePct: 60 },
  ])
    assert.equal(policy.loopLicenseInput.safeParse(data).success, false);
  assert.equal(policy.publicationIsActive("REVOKED", null, null), false);
  assert.equal(policy.publicationIsActive("AUTHORIZED", null, "2000-01-01"), false);
});

test("concurrent reviewer calls cannot approve the same lifecycle twice", async () => {
  const f = await fixture();
  try {
    const data = {
      titleId: "title-123",
      stage: "QC",
      decision: "APPROVE",
      note: "Verified playback review",
    };
    const results = await Promise.allSettled([
      f.sql.transaction((tx) => f.review(tx, qc, data)),
      f.sql.transaction((tx) => f.review(tx, qc, data)),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal((await f.sql.query("select * from bridge_qc_cases")).length, 1);
  } finally {
    await f.db.close();
  }
});

test("unassigned Legal Reviewer cannot approve a title", async () => {
  const f = await fixture();
  try {
    const saved = (await f.sql.transaction((tx) => f.save(tx, admin, license))) as { grantId: string };
    await f.sql.transaction((tx) => f.review(tx, qc, {
      titleId: "title-123", stage: "QC", decision: "APPROVE", note: "QC passed",
    }));
    await satisfyLegalGates(f, saved.grantId);
    await assert.rejects(
      f.sql.transaction((tx) => f.review(tx, legal, {
        titleId: "title-123", stage: "LEGAL", decision: "APPROVE",
        note: "Review title agreement", grantId: saved.grantId,
      })),
      /active title-specific Legal Reviewer assignment is required/i,
    );
    assert.equal((await f.sql.query<{ status: string }>("select status from bridge_rights_grants"))[0].status, "DRAFT");
    assert.equal((await f.sql.query("select * from bridge_legal_cases where status='APPROVED'")).length, 0);
  } finally {
    await f.db.close();
  }
});

test("Admin cannot approve rights even when an assignment exists", async () => {
  const f = await fixture();
  try {
    await assignLegalReviewer(f, "legal");
    await assert.rejects(
      f.sql.transaction((tx) => f.review(tx, admin, {
        titleId: "title-123", stage: "LEGAL", decision: "APPROVE",
        note: "Admin attempts legal approval",
      })),
      /Forbidden/,
    );
    assert.equal((await f.sql.query("select * from bridge_legal_cases where status='APPROVED'")).length, 0);
  } finally {
    await f.db.close();
  }
});

test("legal approval remains blocked until owner acceptance and independent evidence review", async () => {
  const f = await fixture();
  try {
    const saved = (await f.sql.transaction((tx) => f.save(tx, admin, license))) as {
      grantId: string;
    };
    await f.sql.transaction((tx) =>
      f.review(tx, qc, {
        titleId: "title-123",
        stage: "QC",
        decision: "APPROVE",
        note: "QC passed",
      }),
    );
    await assignLegalReviewer(f);
    await assert.rejects(
      f.sql.transaction((tx) =>
        f.review(tx, legal, {
          titleId: "title-123",
          stage: "LEGAL",
          decision: "APPROVE",
          note: "Cannot approve without owner acceptance and evidence",
          grantId: saved.grantId,
        }),
      ),
      /owner electronic acceptance.*executed agreement.*ownership evidence/i,
    );
    assert.equal(
      (await f.sql.query<{ status: string }>("select status from bridge_rights_grants"))[0].status,
      "DRAFT",
    );
  } finally {
    await f.db.close();
  }
});

test("Super Admin cannot self-approve a rights grant; an independent legal reviewer is required", async () => {
  const f = await fixture();
  try {
    const superAdmin = { ...owner, userId: "super-admin", internalRole: "super_admin" as const };
    const saved = (await f.sql.transaction((tx) => f.save(tx, superAdmin, license))) as {
      grantId: string;
    };
    await f.sql.transaction((tx) =>
      f.review(tx, superAdmin, {
        titleId: "title-123",
        stage: "QC",
        decision: "APPROVE",
        note: "Super Admin verified current master and artwork",
      }),
    );
    await satisfyLegalGates(f, saved.grantId);
    await assert.rejects(
      f.sql.transaction((tx) =>
        f.review(tx, superAdmin, {
          titleId: "title-123",
          stage: "LEGAL",
          decision: "APPROVE",
          note: "Super Admin cannot approve the draft they authored",
          grantId: saved.grantId,
        }),
      ),
      /Only a Legal Reviewer can perform independent rights approval/i,
    );
    assert.equal(
      (await f.sql.query<{ status: string }>("select status from bridge_titles"))[0].status,
      "RIGHTS_REVIEW",
    );
    assert.equal(
      (await f.sql.query<{ status: string }>("select status from bridge_rights_grants"))[0].status,
      "DRAFT",
    );
    assert.equal((await f.sql.query("select * from bridge_legal_cases where status='APPROVED'")).length, 0);
  } finally {
    await f.db.close();
  }
});

test("license author cannot approve their own agreement", async () => {
  const f = await fixture();
  try {
    const admin = { ...owner, userId: "admin", internalRole: "admin" as const };
    const legalReviewer = { ...admin, internalRole: "legal_reviewer" as const };
    const saved = (await f.sql.transaction((tx) => f.save(tx, admin, license))) as {
      grantId: string;
    };
    await f.sql.query("update bridge_titles set status='RIGHTS_REVIEW'");
    await f.sql.query("update bridge_rights_grants set window_start=now(), window_end=now() + interval '5 years' where id=$1", [saved.grantId]);
    await satisfyLegalGates(f, saved.grantId);
    await assignLegalReviewer(f, "admin");
    await assert.rejects(
      f.sql.transaction((tx) =>
        f.review(tx, legalReviewer, {
          titleId: "title-123",
          stage: "LEGAL",
          decision: "APPROVE",
          note: "Agreement checked",
          grantId: saved.grantId,
        }),
      ),
      /licence author cannot independently approve/i,
    );
    assert.equal(
      (await f.sql.query<{ status: string }>("select status from bridge_rights_grants"))[0].status,
      "DRAFT",
    );
  } finally {
    await f.db.close();
  }
});


test("Submit for QC advances PREPARING with the referenced vertical poster and writes lifecycle plus audit only", async () => {
  const f = await fixture();
  try {
    await f.sql.query(`
      insert into bridge_titles(id,owner_user_id,status,master_key,poster_key,updated_at)
      values ('qc-submit-title','owner','PREPARING','sealed/qc-master','sealed/qc-poster',now())
    `);
    await f.sql.query(`
      insert into bridge_assets values
        ('qc-master','qc-submit-title','master','sealed/qc-master',4096),
        ('qc-old-poster','qc-submit-title','poster','older/unreferenced-poster',512),
        ('qc-vertical-poster','qc-submit-title','poster_vertical','sealed/qc-poster',1024)
    `);
    const title = {
      id: "qc-submit-title",
      status: "PREPARING" as const,
      masterKey: "sealed/qc-master",
      posterKey: "sealed/qc-poster",
    };
    const result = await submitTitleForQc(f.sql, title, "owner", "Submit verified title for QC");
    assert.equal(result.title.status, "QC_REVIEW");
    assert.equal(
      (await f.sql.query<{ status: string }>(
        "select status from bridge_titles where id='qc-submit-title'",
      ))[0].status,
      "QC_REVIEW",
    );
    assert.equal(
      (await f.sql.query(
        "select * from bridge_title_events where title_id='qc-submit-title' and from_status='PREPARING' and to_status='QC_REVIEW'",
      )).length,
      1,
    );
    assert.equal(
      (await f.sql.query(
        "select * from bridge_audit_logs where entity_id='qc-submit-title' and action='title.advance'",
      )).length,
      1,
    );
    assert.equal(
      (await f.sql.query(
        "select * from bridge_qc_cases where title_id='qc-submit-title'",
      )).length,
      0,
    );
  } finally {
    await f.db.close();
  }
});
