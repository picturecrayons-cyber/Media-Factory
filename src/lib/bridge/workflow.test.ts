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
import * as legalEvidencePolicy from "./title-legal-evidence-policy.ts";
import { submitTitleForQc } from "./title-submission.ts";
import { assertLicensingReady } from "./licensing-ready.ts";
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
      name text,
      synopsis text,
      language text,
      master_language text,
      content_type text,
      owner_user_id text,
      owner_account_type text not null default 'independent_creator',
      owner_organization_id uuid,
      status text,
      master_key text,
      poster_key text,
      rights_submission_status text,
      updated_at timestamptz
    );
    create table bridge_assets(id text,title_id text,kind text,s3_key text,byte_size bigint,sha256 text,checksum_sha256 text);
    create table bridge_title_events(title_id text,from_status text,to_status text,actor_user_id text,note text);
    create table bridge_audit_logs(actor_user_id text,action text,entity_type text,entity_id text,metadata text);
    create table bridge_title_submission_intake(title_id text, buyer_channels jsonb, screener_mode text, screener_url text, authority_type text, authorization_evidence_type text, authorization_confirmed boolean);
    `);
    await db.exec(
      readFileSync(
        new URL("../../../migrations/0010_bridge_prd_phase1.sql", import.meta.url),
        "utf8",
      ).replaceAll("public.", `${schema}.`),
    );
    await db.exec(`
      DO $role$ BEGIN
        if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
        if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
        if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
      END $role$;
    `);
    await db.exec(
      readFileSync(
        new URL("../../../supabase/draft-migrations/20261128193000_bridge_private_title_legal_evidence.sql", import.meta.url),
        "utf8",
      ).replaceAll("public.", `${schema}.`),
    );
    await db.exec(`insert into bridge_titles(id,name,synopsis,language,master_language,content_type,owner_user_id,status,master_key,poster_key,updated_at)
      values('title-123','Test Title','Test synopsis','Malayalam','Malayalam','FEATURE','owner','QC_REVIEW','sealed/master','sealed/poster',now());
    insert into bridge_assets(id,title_id,kind,s3_key,byte_size,sha256,checksum_sha256) values
      ('master','title-123','master','sealed/master',100,repeat('a',64),repeat('a',64)),
      ('legacy-poster','title-123','poster','older/unreferenced-poster',100,null,null),
      ('poster-vertical','title-123','poster_vertical','sealed/poster',100,repeat('b',64),repeat('b',64)),
      ('screener','title-123','screener','sealed/screener',100,repeat('c',64),repeat('c',64));
    insert into bridge_asset_versions(title_id,asset_group,asset_type,version,language,s3_key,checksum_sha256,byte_size,processing_state,created_by)
      values('title-123','VIDEO','MASTER',1,'Malayalam','sealed/master',repeat('a',64),100,'PASSED','owner');
    insert into bridge_destination_packages(title_id,destination,readiness_state)
      values('title-123','CRAYONS_LOOP','READY');`);
    await db.exec(`insert into bridge_rights_grants(
      title_id,territories,languages,media,window_start,window_end,exclusivity,evidence,created_by
    ) values (
      'title-123','["WORLDWIDE"]'::jsonb,'["Malayalam"]'::jsonb,'["OTT / Streaming","TVOD"]'::jsonb,
      now() - interval '1 day', now() + interval '365 days','NON_EXCLUSIVE',
      '[{"type":"RIGHTS_AGREEMENT","sublicensing":"NEGOTIABLE","promotionalRights":"LIMITED"}]'::jsonb,
      'owner'
    )`);
    await db.exec(`insert into bridge_title_submission_intake(title_id,buyer_channels,screener_mode,screener_url,authority_type,authorization_evidence_type,authorization_confirmed)
      values('title-123','["Crayons Loop"]'::jsonb,'PRIVATE_BRIDGE',null,'RIGHTS_OWNER','RIGHTS_AGREEMENT',true)`);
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
      "./licensing-ready": { assertLicensingReady },
    "./env": {bridgeEnv:{}},
      "./workflow-policy": policy,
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
    return { db, sql, save: exports.saveLoopLicense, updateWindow: exports.updateLoopLicenseWindow, review: exports.reviewWorkflow };
  } catch (error) {
    await db.close();
    throw error;
  }
}
const owner = {
  userId: "owner",
  emailVerified: true,
  accountType: "independent_creator" as const,
  internalRole: null,
};
const qc = { ...owner, userId: "qc", internalRole: "qc_reviewer" as const };
const legal = { ...owner, userId: "legal", internalRole: "legal_reviewer" as const };
const superAdmin = { ...owner, userId: "super", internalRole: "super_admin" as const };
const license = {
  titleId: "title-123",
  territories: ["WORLDWIDE"],
  languages: ["Malayalam"],
  windowStart: "2026-11-28T00:00:00.000Z",
  windowEnd: "2027-01-01T00:00:00.000Z",
  exclusivity: "NON_EXCLUSIVE",
  agreementReference: "agreement-123",
  ownershipReference: "ownership-123",
  rightsOwnerSharePct: 80,
  distributorSharePct: 20,
};

test("real SQL services persist QC, independently approved license, lifecycle and audit", async () => {
  const f = await fixture();
  try {
    const saved = (await f.sql.transaction((tx) => f.save(tx, superAdmin, license))) as {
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
    await f.sql.query(`update bridge_destination_packages
      set rights_grant_id='${saved.grantId}',
          qc_case_id=(select id from bridge_qc_cases where title_id='title-123' and status='PASSED' order by created_at desc limit 1)
      where title_id='title-123'`);
    await f.sql.query(`insert into bridge_title_legal_evidence(
        id,title_id,rights_grant_id,evidence_type,file_name,content_type,byte_size,object_key,upload_status,review_status,uploaded_by
      ) values
      ('00000000-0000-4000-8000-000000000011','title-123','${saved.grantId}','RIGHTS_AGREEMENT','agreement.pdf','application/pdf',123,'private/agreement.pdf','VERIFIED','ACCEPTED','owner'),
      ('00000000-0000-4000-8000-000000000012','title-123','${saved.grantId}','CHAIN_OF_TITLE','chain.pdf','application/pdf',123,'private/chain.pdf','VERIFIED','ACCEPTED','owner')`);
    await f.sql.transaction((tx) =>
      f.review(tx, superAdmin, {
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
      (await f.sql.query<{ status: string }>("select status from bridge_rights_grants order by created_at desc limit 1"))[0].status,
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
test("license window validation rejects missing, malformed, equal and reversed dates", () => {
  assert.equal(policy.validateLoopLicenseWindow("", ""), "Enter both license start and end dates.");
  assert.equal(policy.validateLoopLicenseWindow("not-a-date", "2026-12-01T00:00"), "Enter valid license start and end dates.");
  assert.equal(policy.validateLoopLicenseWindow("2026-12-01T10:00", "2026-12-01T10:00"), "License end must be after the start date.");
  assert.equal(policy.validateLoopLicenseWindow("2026-12-02T10:00", "2026-12-01T10:00"), "License end must be after the start date.");
  assert.equal(policy.validateLoopLicenseWindow("2026-12-01T10:00", "2026-12-02T10:00"), null);
});

test("datetime-local conversion preserves local wall-clock fields and handles legacy values", () => {
  assert.equal(policy.toLocalDateTimeInput(null), "");
  assert.equal(policy.toLocalDateTimeInput("not-a-date"), "");
  const date = new Date(2026, 10, 29, 14, 35);
  assert.equal(policy.toLocalDateTimeInput(date), "2026-11-29T14:35");
});

test("license date formatting handles missing, invalid legacy and valid timestamps", () => {
  assert.equal(policy.formatLicenseDate(null), "Dates missing");
  assert.equal(policy.formatLicenseDate("not-a-date"), "Invalid date — legacy record");
  assert.match(policy.formatLicenseDate("2026-11-29T00:00:00.000Z"), /2026/);
});

test("license constraints reject unsupported territory, bad window and invalid share totals", () => {
  assert.equal(policy.loopLicenseInput.safeParse(license).success, true);
  for (const data of [
    { ...license, territories: ["IN"] },
    { ...license, windowEnd: license.windowStart },
    { ...license, exclusivity: "EXCLUSIVE" },
    { ...license, distributorSharePct: 30 },
  ])
    assert.equal(policy.loopLicenseInput.safeParse(data).success, false);
  assert.equal(policy.publicationIsActive("REVOKED", null, null), false);
  assert.equal(policy.publicationIsActive("AUTHORIZED", null, "2000-01-01"), false);
});

test("legal approval rejects incomplete legacy rights evidence without advancing the title", async () => {
  const f = await fixture();
  try {
    const saved = (await f.sql.transaction((tx) => f.save(tx, superAdmin, license))) as {
      grantId: string;
    };
    await f.sql.query("update bridge_titles set status='RIGHTS_REVIEW' where id='title-123'");
    await f.sql.query(
      "update bridge_rights_grants set window_start=null, window_end=null, media='[\"TVOD\"]'::jsonb, evidence=$2::jsonb where id=$1",
      [saved.grantId, JSON.stringify([{ note: "Founder declaration only" }])],
    );
    await assert.rejects(
      f.sql.transaction((tx) =>
        f.review(tx, superAdmin, {
          titleId: "title-123",
          stage: "LEGAL",
          decision: "APPROVE",
          note: "Review the recorded ownership declaration",
          grantId: saved.grantId,
        }),
      ),
      /License evidence incomplete/,
    );
    assert.equal(
      (await f.sql.query<{ status: string }>("select status from bridge_titles where id='title-123'"))[0].status,
      "RIGHTS_REVIEW",
    );
    assert.equal(
      (await f.sql.query<{ status: string }>("select status from bridge_rights_grants where id=$1", [saved.grantId]))[0].status,
      "DRAFT",
    );
    assert.equal((await f.sql.query("select * from bridge_legal_cases")).length, 0);
  } finally {
    await f.db.close();
  }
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

test("verified Super Admin can approve their own license draft as the single Bridge approval authority", async () => {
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
    await f.sql.query(`update bridge_destination_packages
      set rights_grant_id='${saved.grantId}',
          qc_case_id=(select id from bridge_qc_cases where title_id='title-123' and status='PASSED' order by created_at desc limit 1)
      where title_id='title-123'`);
    await f.sql.query(`insert into bridge_title_legal_evidence(
        id,title_id,rights_grant_id,evidence_type,file_name,content_type,byte_size,object_key,upload_status,review_status,uploaded_by,reviewed_by,reviewed_at
      ) values
      ('00000000-0000-4000-8000-000000000021','title-123','${saved.grantId}','RIGHTS_AGREEMENT','agreement.pdf','application/pdf',123,'private/super-admin-agreement.pdf','VERIFIED','ACCEPTED','owner','legal-reviewer',now()),
      ('00000000-0000-4000-8000-000000000022','title-123','${saved.grantId}','CHAIN_OF_TITLE','chain.pdf','application/pdf',123,'private/super-admin-chain.pdf','VERIFIED','ACCEPTED','owner','legal-reviewer',now())`);
    await f.sql.transaction((tx) =>
      f.review(tx, superAdmin, {
        titleId: "title-123",
        stage: "LEGAL",
        decision: "APPROVE",
        note: "Super Admin reviewed the recorded rights agreement evidence",
        grantId: saved.grantId,
      }),
    );
    assert.equal(
      (await f.sql.query<{ status: string }>("select status from bridge_titles"))[0].status,
      "LICENSING_READY",
    );
    assert.equal(
      (await f.sql.query<{ status: string }>("select status from bridge_rights_grants order by created_at desc limit 1"))[0].status,
      "VALID",
    );
    assert.equal((await f.sql.query("select * from bridge_qc_cases where status='PASSED'")).length, 1);
    assert.equal((await f.sql.query("select * from bridge_legal_cases where status='APPROVED'")).length, 1);
    assert.equal((await f.sql.query("select * from bridge_audit_logs")).length, 3);
  } finally {
    await f.db.close();
  }
});

test("Legal Reviewer cannot approve the rights grant; Super Admin is the approval authority", async () => {
  const f = await fixture();
  try {
    const superAdmin = { ...owner, userId: "super-admin", internalRole: "super_admin" as const };
    const legalReviewer = { ...owner, userId: "legal-reviewer", internalRole: "legal_reviewer" as const };
    const saved = (await f.sql.transaction((tx) => f.save(tx, superAdmin, license))) as {
      grantId: string;
    };
    await f.sql.query("update bridge_titles set status='RIGHTS_REVIEW'");
    await assert.rejects(
      f.sql.transaction((tx) =>
        f.review(tx, legalReviewer, {
          titleId: "title-123",
          stage: "LEGAL",
          decision: "APPROVE",
          note: "Evidence documents reviewed",
          grantId: saved.grantId,
        }),
      ),
      /Verified Super Admin access required to approve a rights grant/,
    );
    assert.equal(
      (await f.sql.query<{ status: string }>("select status from bridge_rights_grants order by created_at desc limit 1"))[0].status,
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
      insert into bridge_assets(id,title_id,kind,s3_key,byte_size,sha256,checksum_sha256) values
        ('qc-master','qc-submit-title','master','sealed/qc-master',4096,repeat('d',64),repeat('d',64)),
        ('qc-old-poster','qc-submit-title','poster','older/unreferenced-poster',512,null,null),
        ('qc-vertical-poster','qc-submit-title','poster_vertical','sealed/qc-poster',1024,repeat('e',64),repeat('e',64))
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


test("legal approval requires verified and independently accepted agreement plus chain-of-title evidence", () => {
  const missing = policy.titleLegalEvidenceBlockers([]);
  assert.equal(missing.length, 2);
  const uploadOnly = policy.titleLegalEvidenceBlockers([
    { id: "agreement", evidence_type: "DISTRIBUTION_AGREEMENT", upload_status: "VERIFIED", review_status: "PENDING_REVIEW" },
    { id: "chain", evidence_type: "CHAIN_OF_TITLE", upload_status: "VERIFIED", review_status: "PENDING_REVIEW" },
  ]);
  assert.equal(uploadOnly.length, 2);
  const rejected = policy.titleLegalEvidenceBlockers([
    { id: "agreement-rejected", evidence_type: "DISTRIBUTION_AGREEMENT", upload_status: "VERIFIED", review_status: "REJECTED" },
    { id: "chain-rejected", evidence_type: "CHAIN_OF_TITLE", upload_status: "VERIFIED", review_status: "REJECTED" },
  ]);
  assert.equal(rejected.length, 2);
  const accepted = policy.titleLegalEvidenceBlockers([
    { id: "agreement", evidence_type: "DISTRIBUTION_AGREEMENT", upload_status: "VERIFIED", review_status: "ACCEPTED" },
    { id: "chain", evidence_type: "CHAIN_OF_TITLE", upload_status: "VERIFIED", review_status: "ACCEPTED" },
    { id: "unverified", evidence_type: "AUTHORIZATION_LETTER", upload_status: "PENDING_UPLOAD", review_status: "ACCEPTED" },
  ]);
  assert.deepEqual(accepted, []);
});


test("private title legal evidence is isolated to the title owner and designated legal roles", () => {
  const title = { ownerUserId: "owner", ownerAccountType: "independent_creator" as const, status: "RIGHTS_REVIEW" as const };
  const otherCreator = { ...owner, userId: "other" };
  const buyer = { ...owner, userId: "buyer", accountType: "buyer" as const };
  const legalReviewer = { ...owner, userId: "legal", internalRole: "legal_reviewer" as const };
  const superAdmin = { ...owner, userId: "super", internalRole: "super_admin" as const };
  const ordinaryAdmin = { ...owner, userId: "admin", internalRole: "admin" as const };
  const unverifiedOwner = { ...owner, emailVerified: false };

  assert.equal(legalEvidencePolicy.canManageTitleLegalEvidence(owner, title), true);
  assert.equal(legalEvidencePolicy.canReadTitleLegalEvidence(owner, title), true);
  assert.equal(legalEvidencePolicy.canManageTitleLegalEvidence(otherCreator, title), false);
  assert.equal(legalEvidencePolicy.canReadTitleLegalEvidence(otherCreator, title), false);
  assert.equal(legalEvidencePolicy.canReadTitleLegalEvidence(buyer, title), false);
  const publishedTitle = { ...title, status: "LIVE_FOR_BUYERS" as const };
  assert.equal(legalEvidencePolicy.canReadTitleLegalEvidence(buyer, publishedTitle), false);
  assert.equal(legalEvidencePolicy.canManageTitleLegalEvidence(buyer, title), false);
  assert.equal(legalEvidencePolicy.canReadTitleLegalEvidence(legalReviewer, title), true);
  assert.equal(legalEvidencePolicy.canManageTitleLegalEvidence(legalReviewer, title), true);
  assert.equal(legalEvidencePolicy.canReviewTitleLegalEvidence(legalReviewer), true);
  assert.equal(legalEvidencePolicy.canReadTitleLegalEvidence(superAdmin, title), true);
  assert.equal(legalEvidencePolicy.canReviewTitleLegalEvidence(superAdmin), false);
  assert.equal(legalEvidencePolicy.canReadTitleLegalEvidence(ordinaryAdmin, title), false);
  assert.equal(legalEvidencePolicy.canReadTitleLegalEvidence(unverifiedOwner, title), false);
});


test("legal approval fails closed when documentary evidence is missing", async () => {
  const f = await fixture();
  try {
    const saved = (await f.sql.transaction((tx) => f.save(tx, superAdmin, license))) as { grantId: string };
    await f.sql.transaction((tx) => f.review(tx, qc, {
      titleId: "title-123", stage: "QC", decision: "APPROVE", note: "Playback and technical checks completed",
    }));
    await f.sql.query(`update bridge_destination_packages
      set rights_grant_id='${saved.grantId}',
          qc_case_id=(select id from bridge_qc_cases where title_id='title-123' and status='PASSED' order by created_at desc limit 1)
      where title_id='title-123'`);
    await assert.rejects(
      f.sql.transaction((tx) => f.review(tx, superAdmin, {
        titleId: "title-123", stage: "LEGAL", decision: "APPROVE",
        note: "Reviewed the proposed rights and agreement scope", grantId: saved.grantId,
      })),
      /Private legal documents incomplete/,
    );
    assert.equal((await f.sql.query<{status:string}>("select status from bridge_titles"))[0].status,"RIGHTS_REVIEW");
    assert.equal((await f.sql.query<{status:string}>("select status from bridge_rights_grants"))[0].status,"DRAFT");
    assert.equal((await f.sql.query("select * from bridge_legal_cases")).length,0);
  } finally {
    await f.db.close();
  }
});


test("updating an existing Loop DRAFT persists its dates on the same grant and audits the change", async () => {
  const f = await fixture();
  try {
    const saved = (await f.sql.transaction((tx) => f.save(tx, superAdmin, license))) as { grantId: string };
    const start = "2026-12-05T10:30:00.000Z";
    const end = "2027-02-05T10:30:00.000Z";
    const updated = (await f.sql.transaction((tx) => f.updateWindow(tx, superAdmin, {
      titleId: "title-123", grantId: saved.grantId, windowStart: start, windowEnd: end,
    }))) as { grantId: string; windowStart: string; windowEnd: string };
    assert.equal(updated.grantId, saved.grantId);
    assert.equal(new Date(updated.windowStart).toISOString(), start);
    assert.equal(new Date(updated.windowEnd).toISOString(), end);
    const rows = await f.sql.query<{ id: string; window_start: string; window_end: string; status: string }>(
      "select id,window_start,window_end,status from bridge_rights_grants where id=$1", [saved.grantId],
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.id, saved.grantId);
    assert.equal(new Date(rows[0]!.window_start).toISOString(), start);
    assert.equal(new Date(rows[0]!.window_end).toISOString(), end);
    assert.equal(rows[0]?.status, "DRAFT");
    const audit = await f.sql.query<{ action: string; metadata: string }>(
      "select action,metadata from bridge_audit_logs where action='license.loop_draft_window_updated' and entity_id='title-123'",
    );
    assert.equal(audit.length, 1);
    assert.match(audit[0]!.metadata, new RegExp(saved.grantId));
  } finally {
    await f.db.close();
  }
});

test("existing Loop grant date update rejects non-Super Admins and non-DRAFT grants", async () => {
  const f = await fixture();
  try {
    const saved = (await f.sql.transaction((tx) => f.save(tx, superAdmin, license))) as { grantId: string };
    const change = { titleId: "title-123", grantId: saved.grantId, windowStart: "2026-12-05T10:30:00.000Z", windowEnd: "2027-02-05T10:30:00.000Z" };
    await assert.rejects(f.sql.transaction((tx) => f.updateWindow(tx, owner, change)), /Verified Super Admin/);
    await f.sql.query("update bridge_rights_grants set status='VALID' where id=$1", [saved.grantId]);
    await assert.rejects(f.sql.transaction((tx) => f.updateWindow(tx, superAdmin, change)), /Only the selected DRAFT grant/);
  } finally {
    await f.db.close();
  }
});

test("repeated identical Loop TVOD submission is idempotent and reuses the exact DRAFT grant", async () => {
  const f = await fixture();
  try {
    const first = (await f.sql.transaction((tx) => f.save(tx, superAdmin, license))) as { grantId: string };
    const repeated = (await f.sql.transaction((tx) => f.save(tx, superAdmin, license))) as { grantId: string; reused?: boolean };
    assert.equal(repeated.grantId, first.grantId);
    assert.equal(repeated.reused, true);
    const grants = await f.sql.query<{ id: string; status: string }>(
      "select id,status from bridge_rights_grants where grant_type='DISTRIBUTION' and media @> '[\"CRAYONS_LOOP\",\"TVOD\"]'::jsonb",
    );
    assert.equal(grants.length, 1);
    assert.equal(grants[0]?.id, first.grantId);
    assert.equal(grants[0]?.status, "DRAFT");
    assert.equal((await f.sql.query("select * from bridge_audit_logs where action='license.loop_draft'")).length, 1);
  } finally {
    await f.db.close();
  }
});

test("legacy Loop TVOD draft with NULL dates blocks new creation and is never silently bypassed", async () => {
  const f = await fixture();
  try {
    await f.sql.query(`insert into bridge_rights_grants(
      title_id,grant_type,territories,languages,media,window_start,window_end,exclusivity,evidence,status,created_by
    ) values (
      'title-123','DISTRIBUTION','["WORLDWIDE"]'::jsonb,'["Malayalam"]'::jsonb,
      '["CRAYONS_LOOP","TVOD"]'::jsonb,null,null,'NON_EXCLUSIVE',
      '[{"agreementReference":"agreement-123","ownershipReference":"ownership-123","commercialTerms":{"rightsOwnerSharePct":80,"distributorSharePct":20}}]'::jsonb,
      'DRAFT','super'
    )`);
    await assert.rejects(
      f.sql.transaction((tx) => f.save(tx, superAdmin, license)),
      /incomplete legacy Loop TVOD draft needs manual reconciliation/,
    );
    assert.equal((await f.sql.query("select * from bridge_rights_grants where grant_type='DISTRIBUTION'")).length, 1);
  } finally {
    await f.db.close();
  }
});

test("Creator and Studio owners cannot create or approve Loop rights drafts", async () => {
  const f = await fixture();
  try {
    await assert.rejects(
      f.sql.transaction((tx) => f.save(tx, owner, license)),
      /Verified Super Admin access required/,
    );
    await assert.rejects(
      f.sql.transaction((tx) => f.review(tx, legal, {
        titleId: "title-123",
        stage: "LEGAL",
        decision: "APPROVE",
        note: "Attempted direct grant approval",
        grantId: "00000000-0000-4000-8000-000000000001",
      })),
      /Verified Super Admin access required/,
    );
    assert.equal((await f.sql.query("select * from bridge_rights_grants")).length, 1);
    assert.equal((await f.sql.query("select * from bridge_legal_cases")).length, 0);
  } finally {
    await f.db.close();
  }
});


test("accepted legal documents linked to another rights grant cannot approve the selected grant", async () => {
  const f = await fixture();
  try {
    const saved = (await f.sql.transaction((tx) => f.save(tx, superAdmin, license))) as { grantId: string };
    const [otherGrant] = await f.sql.query<{ id: string }>("select id from bridge_rights_grants where created_by='owner' limit 1");
    if (!otherGrant) throw new Error("Original intake rights grant fixture missing.");
    await f.sql.transaction((tx) => f.review(tx, qc, {
      titleId: "title-123", stage: "QC", decision: "APPROVE", note: "Playback and technical checks completed",
    }));
    await f.sql.query(`insert into bridge_title_legal_evidence(
        id,title_id,rights_grant_id,evidence_type,file_name,content_type,byte_size,object_key,upload_status,review_status,uploaded_by
      ) values
      ('00000000-0000-4000-8000-000000000013','title-123','${otherGrant.id}','RIGHTS_AGREEMENT','other-agreement.pdf','application/pdf',123,'private/other-agreement.pdf','VERIFIED','ACCEPTED','owner'),
      ('00000000-0000-4000-8000-000000000014','title-123','${otherGrant.id}','CHAIN_OF_TITLE','other-chain.pdf','application/pdf',123,'private/other-chain.pdf','VERIFIED','ACCEPTED','owner')`);
    await assert.rejects(
      f.sql.transaction((tx) => f.review(tx, superAdmin, {
        titleId: "title-123", stage: "LEGAL", decision: "APPROVE",
        note: "Attempt approval using unrelated evidence", grantId: saved.grantId,
      })),
      /Private legal documents incomplete/,
    );
    assert.equal((await f.sql.query<{status:string}>("select status from bridge_titles"))[0].status,"RIGHTS_REVIEW");
    assert.equal((await f.sql.query<{status:string}>("select status from bridge_rights_grants"))[0].status,"DRAFT");
  } finally {
    await f.db.close();
  }
});


test("Loop rights draft cannot expand a declared territory scope", async () => {
  const f = await fixture();
  try {
    await f.sql.query(`update bridge_rights_grants set territories='["IN"]'::jsonb where title_id='title-123'`);
    await assert.rejects(
      f.sql.transaction((tx) => f.save(tx, superAdmin, license)),
      /WORLDWIDE territory/,
    );
    assert.equal((await f.sql.query("select * from bridge_rights_grants")).length, 1);
  } finally {
    await f.db.close();
  }
});

test("Loop rights draft requires Crayons Loop buyer access to be declared", async () => {
  const f = await fixture();
  try {
    await f.sql.query(`update bridge_title_submission_intake set buyer_channels='["OTT platform"]'::jsonb where title_id='title-123'`);
    await assert.rejects(
      f.sql.transaction((tx) => f.save(tx, superAdmin, license)),
      /does not include Crayons Loop/,
    );
    assert.equal((await f.sql.query("select * from bridge_rights_grants")).length, 1);
  } finally {
    await f.db.close();
  }
});


test("Licensing Ready is blocked until the Loop destination package is READY", async () => {
  const f = await fixture();
  try {
    const saved = (await f.sql.transaction((tx) => f.save(tx, superAdmin, license))) as { grantId: string };
    await f.sql.transaction((tx) => f.review(tx, qc, {
      titleId: "title-123", stage: "QC", decision: "APPROVE", note: "Playback and technical checks completed",
    }));
    await f.sql.query(`insert into bridge_title_legal_evidence(
        id,title_id,rights_grant_id,evidence_type,file_name,content_type,byte_size,object_key,upload_status,review_status,uploaded_by
      ) values
      ('00000000-0000-4000-8000-000000000015','title-123','${saved.grantId}','RIGHTS_AGREEMENT','package-agreement.pdf','application/pdf',123,'private/package-agreement.pdf','VERIFIED','ACCEPTED','owner'),
      ('00000000-0000-4000-8000-000000000016','title-123','${saved.grantId}','CHAIN_OF_TITLE','package-chain.pdf','application/pdf',123,'private/package-chain.pdf','VERIFIED','ACCEPTED','owner')`);
    await f.sql.query("update bridge_destination_packages set readiness_state='HOLD' where title_id='title-123'");
    await assert.rejects(
      f.sql.transaction((tx) => f.review(tx, superAdmin, {
        titleId: "title-123", stage: "LEGAL", decision: "APPROVE",
        note: "Approve rights only after destination package checks", grantId: saved.grantId,
      })),
      /LICENSING_READY blocked: destination package/,
    );
    assert.equal((await f.sql.query<{status:string}>("select status from bridge_titles"))[0].status,"RIGHTS_REVIEW");
    assert.equal((await f.sql.query<{status:string}>("select status from bridge_rights_grants order by created_at desc limit 1"))[0].status,"DRAFT");
    assert.equal((await f.sql.query("select * from bridge_legal_cases")).length,0);
  } finally {
    await f.db.close();
  }
});


test("Loop rights draft cannot exceed submitted dates or exclusive scope", async () => {
  const f = await fixture();
  try {
    await f.sql.query("update bridge_rights_grants set window_end='2026-12-01T00:00:00Z' where created_by='owner'");
    await assert.rejects(
      f.sql.transaction((tx) => f.save(tx, superAdmin, license)),
      /dates must remain within the submitted rights window/,
    );
    await f.sql.query("update bridge_rights_grants set window_end=now() + interval '365 days', exclusivity='EXCLUSIVE' where created_by='owner'");
    await assert.rejects(
      f.sql.transaction((tx) => f.save(tx, superAdmin, license)),
      /non-exclusive TVOD draft cannot exceed an exclusive-only submission/,
    );
    assert.equal((await f.sql.query("select * from bridge_rights_grants")).length, 1);
  } finally {
    await f.db.close();
  }
});

test("legal approval fails closed when the selected grant language differs from the recorded master language", async () => {
  const f = await fixture();
  try {
    const saved = (await f.sql.transaction((tx) => f.save(tx, superAdmin, license))) as {
      grantId: string;
    };
    await f.sql.query("update bridge_titles set status='RIGHTS_REVIEW', master_language='Telugu' where id='title-123'");
    await assert.rejects(
      f.sql.transaction((tx) =>
        f.review(tx, superAdmin, {
          titleId: "title-123",
          stage: "LEGAL",
          decision: "APPROVE",
          note: "Verify master language against licensed version",
          grantId: saved.grantId,
        }),
      ),
      /does not match the recorded master language \(Telugu\)/,
    );
    assert.equal(
      (await f.sql.query<{ status: string }>("select status from bridge_rights_grants where id=$1", [saved.grantId]))[0].status,
      "DRAFT",
    );
    assert.equal((await f.sql.query("select * from bridge_legal_cases")).length, 0);
    assert.equal(
      (await f.sql.query<{ status: string }>("select status from bridge_titles where id='title-123'"))[0].status,
      "RIGHTS_REVIEW",
    );
  } finally {
    await f.db.close();
  }
});
