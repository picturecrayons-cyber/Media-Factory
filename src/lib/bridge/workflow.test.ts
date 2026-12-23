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
import * as storyCredits from "./story-concept-credits.ts";
import { submitTitleForQc } from "./title-submission.ts";
import { loadTitle } from "./titles.ts";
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
  // CI may only use this exact disposable service. Hosted/Production targets are forbidden.
  const expected = "postgres://workflow_test:workflow_test@127.0.0.1:5432/bridge_workflow_test";
  if (binding !== expected || process.env.CI !== "true")
    throw new Error("Refusing non-ephemeral workflow test database");
  const schema = "workflow_" + randomUUID().replaceAll("-", "");
  const pool = new Pool({
    connectionString: binding,
    max: 4,
    connectionTimeoutMillis: 5000,
    options: "-c statement_timeout=10000 -c lock_timeout=5000",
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
        await client.query(`set local search_path = ${schema}, public`);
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
      try { await pool.query(`drop schema ${schema} cascade`); }
      finally { await pool.end(); }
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
      submission_type text,
      updated_at timestamptz
    );
    create table bridge_assets(id text,title_id text,kind text,s3_key text,byte_size bigint);
    create table bridge_title_events(title_id text,from_status text,to_status text,actor_user_id text,note text);
    create table bridge_audit_logs(actor_user_id text,action text,entity_type text,entity_id text,metadata text);
    create table bridge_title_licenses(id uuid primary key default gen_random_uuid(),title_id text,rights_grant_id uuid,owner_user_id text,status text default 'PENDING_OWNER_ACCEPTANCE',created_by text,created_at timestamptz not null default now());
    alter table bridge_title_licenses
      add column scope text, add column exclusivity text,
      add column revenue_share_percent numeric, add column term_years numeric,
      add column effective_at timestamptz, add column expires_at timestamptz,
      add column agreement_version text, add column owner_accepted_at timestamptz,
      add column owner_accepted_by text, add column approved_at timestamptz,
      add column approved_by text, add column updated_at timestamptz,
      add column agreement_document_id text, add column approved_rights_model text,
      add column approved_term_type text,
      add column approved_third_party_distribution_policy text,
      add column rights_owner_share_percent numeric,
      add column distributor_share_percent numeric,
      add column requested_rights_model text,
      add column requested_term_type text,
      add column requested_third_party_distribution_policy text;
    alter table bridge_title_licenses
      add constraint bridge_title_licenses_require_agreement_schedule check (
        requested_rights_model is not null and requested_term_type is not null
        and requested_third_party_distribution_policy is not null
        and rights_owner_share_percent is not null and distributor_share_percent is not null
        and term_years > 0 and effective_at is not null and expires_at > effective_at);
    create table bridge_notifications(
      id uuid primary key default gen_random_uuid(), event_key text unique,
      recipient_user_id text, category text, title text, message text,
      target_path text, source_type text, source_id text,
      read_at timestamptz, created_at timestamptz default now());
    create table bridge_profiles(user_id text, internal_role text);
    insert into bridge_profiles values ('super-admin','super_admin');
    create table bridge_creator_documents(
      id text primary key, document_type text, file_name text, status text,
      revoked_at timestamptz, verified_at timestamptz, owner_user_id text,
      owner_organization_id uuid);
    create table bridge_title_document_links(
      document_id text, title_id text, evidence_type text);
    create table bridge_legal_evidence_reviews(
      id uuid primary key default gen_random_uuid(), title_id text,
      source_kind text, document_id text, decision text,
      reviewer_user_id text, reviewed_at timestamptz default now());`);
    await db.exec("create schema if not exists auth");
    await db.exec("create role anon nologin");
    await db.exec("create role authenticated nologin");
    await db.exec("create or replace function auth.uid() returns uuid language sql stable as $fn$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $fn$");
    await db.exec("grant usage on schema public,auth to anon,authenticated");
    await db.exec("grant execute on function auth.uid() to anon,authenticated");
    await db.exec("create schema if not exists auth");
    await db.exec("create role anon nologin");
    await db.exec("create role authenticated nologin");
    await db.exec("create or replace function auth.uid() returns uuid language sql stable as $fn$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $fn$");
    await db.exec("grant usage on schema public,auth to anon,authenticated");
    await db.exec("grant execute on function auth.uid() to anon,authenticated");
    await db.exec(
      readFileSync(
        new URL("../../../migrations/0010_bridge_prd_phase1.sql", import.meta.url),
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
      "./story-concept-credits": storyCredits,
      "./titles": { loadTitle: async (titleId: string) => {
        const rows = await sql.query<{
          id: string; owner_user_id: string; owner_account_type: string;
          owner_organization_id: string | null; status: string;
        }>("select id,owner_user_id,owner_account_type,owner_organization_id,status from bridge_titles where id=$1 limit 1", [titleId]);
        if (!rows[0]) return null;
        return {
          id: rows[0].id,
          ownerUserId: rows[0].owner_user_id,
          ownerAccountType: rows[0].owner_account_type,
          ownerOrganizationId: rows[0].owner_organization_id,
          status: rows[0].status,
        };
      } },
    "./env": { bridgeEnv: { appUrl: () => undefined } },
    "./origin": { resolveBridgeCanonicalOrigin: () => "https://bridge.crayonspictures.in" },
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
    const licensingExports: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
    runInNewContext(
      transpileModule(
        readFileSync(new URL("./title-licensing.ts", import.meta.url), "utf8"),
        { compilerOptions: { module: ModuleKind.CommonJS } },
      ).outputText,
      {
        exports: licensingExports,
        Date,
        require: (name: string) => {
          assert.ok(name in modules, name);
          return modules[name];
        },
      },
    );
    return {
      db,
      sql,
      save: exports.saveLoopLicense,
      review: exports.reviewWorkflow,
      acceptLicense: licensingExports.acceptDigitalLicense,
      approveLicense: licensingExports.approveDigitalLicense,
    };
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
const admin = { ...owner, userId: "admin", internalRole: "admin" as const };
const qc = { ...owner, userId: "qc", internalRole: "qc_reviewer" as const };
const legal = { ...owner, userId: "legal", internalRole: "legal_reviewer" as const };
const TEST_STUDIO_ORG = "11111111-1111-4111-8111-111111111111";
const TEST_OTHER_STUDIO_ORG = "22222222-2222-4222-8222-222222222222";

async function seedAuthorizationDatabase(f: Awaited<ReturnType<typeof fixture>>) {
  await f.sql.query("alter table bridge_titles alter column owner_user_id set not null");
  await f.sql.query(`
    create table bridge_organizations(
      id uuid primary key, legal_name text not null, status text not null default 'active'
    );
    create table bridge_organization_memberships(
      organization_id uuid not null, user_id text not null,
      membership_role text not null, status text not null,
      primary key (organization_id,user_id)
    );
    insert into bridge_organizations(id,legal_name) values
      ('${TEST_STUDIO_ORG}','Studio A'),('${TEST_OTHER_STUDIO_ORG}','Studio B');
    insert into bridge_organization_memberships values
      ('${TEST_STUDIO_ORG}','studio-a','member','active'),
      ('${TEST_STUDIO_ORG}','studio-inactive','member','invited'),
      ('${TEST_OTHER_STUDIO_ORG}','studio-b','member','active');
    insert into bridge_titles(id,owner_user_id,owner_account_type,owner_organization_id,status,updated_at) values
      ('creator-a-title','creator-a','independent_creator',null,'DRAFT',now()),
      ('creator-b-title','creator-b','independent_creator',null,'DRAFT',now()),
      ('studio-a-title','studio-owner-a','studio','${TEST_STUDIO_ORG}','DRAFT',now()),
      ('studio-b-title','studio-owner-b','studio','${TEST_OTHER_STUDIO_ORG}','DRAFT',now()),
      ('buyer-visible-title','creator-b','independent_creator',null,'LIVE_FOR_BUYERS',now());
    alter table bridge_titles enable row level security;
  `);
  await f.sql.query(`
    create policy bridge_titles_owner_or_buyer_select on bridge_titles
      for select to authenticated using (
        owner_user_id = auth.uid()::text
        or exists (
          select 1 from bridge_organization_memberships m
          where m.organization_id = bridge_titles.owner_organization_id
            and m.user_id = auth.uid()::text and m.status = 'active'
        )
        or (status in ('LIVE_FOR_BUYERS','IN_NEGOTIATION','LICENSED','DELIVERED')
          and current_setting('request.jwt.claim.account_type',true) = 'buyer')
      );
    grant select on bridge_titles to authenticated;
    create policy bridge_org_member_select on bridge_organization_memberships
      for select to authenticated using (user_id = auth.uid()::text and status = 'active');
    grant select on bridge_organization_memberships to authenticated;
  `);
}

async function asDatabaseRole<T>(f: Awaited<ReturnType<typeof fixture>>, userId: string, accountType: string, fn: (tx: Pick<TestDb,"query">) => Promise<T>): Promise<T> {
  return f.db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [userId]);
    await tx.query("select set_config('request.jwt.claim.account_type',$1,true)", [accountType]);
    await tx.query("set local role authenticated");
    try {
      return await fn(tx);
    } finally {
      await tx.query("reset role");
    }
  });
}

const license = {
  titleId: "title-123",
  territories: ["WORLDWIDE"],
  languages: ["Malayalam"],
  windowStart: "2026-01-01T00:00:00.000Z",
  windowEnd: "2031-01-01T00:00:00.000Z",
  exclusivity: "NON_EXCLUSIVE",
  agreementReference: "agreement-123",
  ownershipReference: "ownership-123",
  rightsOwnerSharePct: 80,
  distributorSharePct: 20,
};

test("database-backed title authorization allows creators only their own records and denies cross-account reads", async () => {
  const f = await fixture();
  try {
    await seedAuthorizationDatabase(f);
    const creatorA = { userId: "creator-a", emailVerified: true, accountType: "independent_creator" as const, internalRole: null };
    const creatorB = { ...creatorA, userId: "creator-b" };
    const owned = await asDatabaseRole(f, creatorA.userId, creatorA.accountType, (tx) => loadTitleInTestTransaction(tx, "creator-a-title"));
    assert.equal(owned?.ownerUserId, "creator-a");
    const crossOwned = await asDatabaseRole(f, creatorA.userId, creatorA.accountType, (tx) => loadTitleInTestTransaction(tx, "creator-b-title"));
    assert.equal(crossOwned, null, "creator A must not read creator B's private title");
    assert.equal(rbac.canReadTitle(creatorA, {
      ownerUserId: "creator-b", ownerAccountType: "independent_creator", status: "DRAFT",
    }), false);
    assert.equal(rbac.canReadTitle(creatorB, {
      ownerUserId: "creator-a", ownerAccountType: "independent_creator", status: "DRAFT",
    }), false);
  } finally {
    await f.db.close();
  }
});

test("database-backed Studio access requires active membership in the exact organization", async () => {
  const f = await fixture();
  try {
    await seedAuthorizationDatabase(f);
    const studioA = { userId: "studio-a", emailVerified: true, accountType: "studio" as const, internalRole: null, organizationId: TEST_STUDIO_ORG };
    const studioB = { ...studioA, userId: "studio-b", organizationId: TEST_OTHER_STUDIO_ORG };
    const inactive = { ...studioA, userId: "studio-inactive" };
    const ownOrg = await asDatabaseRole(f, studioA.userId, studioA.accountType, (tx) => loadTitleInTestTransaction(tx, "studio-a-title"));
    assert.equal(ownOrg?.ownerOrganizationId, TEST_STUDIO_ORG);
    const otherOrg = await asDatabaseRole(f, studioA.userId, studioA.accountType, (tx) => loadTitleInTestTransaction(tx, "studio-b-title"));
    assert.equal(otherOrg, null, "Studio A must not read Studio B's private title");
    const invitedMember = await asDatabaseRole(f, inactive.userId, inactive.accountType, (tx) => loadTitleInTestTransaction(tx, "studio-a-title"));
    assert.equal(invitedMember, null, "invited but inactive memberships do not grant access");
    assert.equal(rbac.canReadTitle(studioA, {
      ownerUserId: "studio-owner-a", ownerAccountType: "studio",
      ownerOrganizationId: TEST_STUDIO_ORG, status: "DRAFT",
    }), true);
    assert.equal(rbac.canReadTitle(studioA, {
      ownerUserId: "studio-owner-b", ownerAccountType: "studio",
      ownerOrganizationId: TEST_OTHER_STUDIO_ORG, status: "DRAFT",
    }), false);
    assert.equal(rbac.canReadTitle(studioB, {
      ownerUserId: "studio-owner-a", ownerAccountType: "studio",
      ownerOrganizationId: TEST_STUDIO_ORG, status: "DRAFT",
    }), false);
  } finally {
    await f.db.close();
  }
});

test("database-backed Buyer can read only the published buyer catalogue, never private creator/studio titles", async () => {
  const f = await fixture();
  try {
    await seedAuthorizationDatabase(f);
    const buyer = { userId: "buyer-a", emailVerified: true, accountType: "buyer" as const, internalRole: null };
    const visible = await asDatabaseRole(f, buyer.userId, buyer.accountType, (tx) => loadTitleInTestTransaction(tx, "buyer-visible-title"));
    assert.equal(visible?.status, "LIVE_FOR_BUYERS");
    assert.equal(await asDatabaseRole(f, buyer.userId, buyer.accountType, (tx) => loadTitleInTestTransaction(tx, "creator-a-title")), null);
    assert.equal(await asDatabaseRole(f, buyer.userId, buyer.accountType, (tx) => loadTitleInTestTransaction(tx, "studio-a-title")), null);
    assert.equal(rbac.canReadTitle(buyer, {
      ownerUserId: "creator-a", ownerAccountType: "independent_creator", status: "DRAFT",
    }), false);
    assert.equal(rbac.canReadTitle(buyer, {
      ownerUserId: "creator-b", ownerAccountType: "independent_creator", status: "LIVE_FOR_BUYERS",
    }), true);
  } finally {
    await f.db.close();
  }
});

test("database-backed Admin and Super Admin internal roles read staff catalog while Admin cannot inherit creator mutation or approval powers", async () => {
  const f = await fixture();
  try {
    await seedAuthorizationDatabase(f);
    const admin = { userId: "admin-a", emailVerified: true, accountType: "independent_creator" as const, internalRole: "admin" as const };
    const superAdmin = { userId: "super-admin-a", emailVerified: true, accountType: "independent_creator" as const, internalRole: "super_admin" as const };
    // Internal staff catalogue reads bypass end-user RLS only through the server's verified service connection.
    // The actor permission matrix itself is asserted against the same seeded records.
    const privateTitle = await loadTitle("creator-b-title");
    assert.equal(privateTitle?.ownerUserId, "creator-b");
    assert.equal(rbac.canReadTitle(admin, privateTitle!), true);
    assert.equal(rbac.canReadTitle(superAdmin, privateTitle!), true);
    assert.equal(rbac.hasPermission(admin, "title.read_catalog"), true);
    assert.equal(rbac.hasPermission(admin, "title.qc_review"), false);
    assert.equal(rbac.hasPermission(admin, "title.rights_review"), false);
    assert.equal(rbac.hasPermission(admin, "title.approve"), false);
    assert.equal(rbac.hasPermission(superAdmin, "title.read_catalog"), true);
    assert.equal(rbac.hasPermission(superAdmin, "title.approve"), true);
    const rlsCreator = await asDatabaseRole(f, admin.userId, admin.accountType, (tx) => loadTitleInTestTransaction(tx, "creator-b-title"));
    assert.equal(rlsCreator, null, "staff cannot impersonate a Creator browser session to bypass RLS");
    assert.equal(await asDatabaseRole(f, superAdmin.userId, superAdmin.accountType, (tx) => loadTitleInTestTransaction(tx, "creator-b-title")), null);
  } finally {
    await f.db.close();
  }
});

async function loadTitleInTestTransaction(tx: Pick<TestDb,"query">, titleId: string) {
  const result = await tx.query<{
    id:string; owner_user_id:string; owner_account_type:string;
    owner_organization_id:string|null; status:string;
  }>("select id,owner_user_id,owner_account_type,owner_organization_id,status from bridge_titles where id=$1 limit 1",[titleId]);
  const row=result.rows[0];
  return row ? {id:row.id,ownerUserId:row.owner_user_id,ownerAccountType:row.owner_account_type,ownerOrganizationId:row.owner_organization_id,status:row.status} : null;
}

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
    await f.sql.transaction((tx) =>
      f.review(tx, legal, {
        titleId: "title-123",
        stage: "LEGAL",
        decision: "APPROVE",
        note: "Ownership and agreement verified",
        grantId: saved.grantId,
        legalConfirmation: true,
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
  for (const data of [
    { ...license, territories: ["IN"] },
    { ...license, windowEnd: license.windowStart },
    { ...license, distributorSharePct: 30 },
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
    // Generic legal approval without explicit confirmation is rejected.
    await assert.rejects(
      f.sql.transaction((tx) =>
        f.review(tx, superAdmin, {
          titleId: "title-123",
          stage: "LEGAL",
          decision: "APPROVE",
          note: "Super Admin reviewed the recorded rights agreement evidence",
          grantId: saved.grantId,
        }),
      ),
      /Explicit legal confirmation is required/,
    );
    await f.sql.transaction((tx) =>
      f.review(tx, superAdmin, {
        titleId: "title-123",
        stage: "LEGAL",
        decision: "APPROVE",
        note: "Super Admin reviewed the recorded rights agreement evidence",
        grantId: saved.grantId,
        legalConfirmation: true,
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
    assert.equal((await f.sql.query("select * from bridge_qc_cases where status='PASSED'")).length, 1);
    assert.equal((await f.sql.query("select * from bridge_legal_cases where status='APPROVED'")).length, 1);
    assert.equal((await f.sql.query("select * from bridge_audit_logs")).length, 3);
    const legalAudit = await f.sql.query<{ metadata: string }>(
      "select metadata from bridge_audit_logs where action='workflow.legal.approve'",
    );
    assert.match(legalAudit[0].metadata, /"actedAsRole":"legal_reviewer"/);
    assert.match(legalAudit[0].metadata, /"sameOperator":true/);
    assert.match(legalAudit[0].metadata, /"legalConfirmation":true/);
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
    await assert.rejects(
      f.sql.transaction((tx) =>
        f.review(tx, legalReviewer, {
          titleId: "title-123",
          stage: "LEGAL",
          decision: "APPROVE",
          note: "Agreement checked",
          grantId: saved.grantId,
          legalConfirmation: true,
        }),
      ),
      /Only the verified Super Admin may approve their own license draft/,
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

const SOLO_TITLE_ID = "cb8c141dc72d727a53a4f35d8851e100"; // Jananam 1947 (approved TVOD template title)
async function soloLicenceFixture(evidence: unknown) {
  const f = await fixture();
  const grantId = randomUUID();
  const licenseId = randomUUID();
  await f.sql.query(
    `insert into bridge_titles(id,owner_user_id,status,master_key,poster_key,updated_at)
     values ('${SOLO_TITLE_ID}','owner','RIGHTS_REVIEW','sealed/master','sealed/poster',now())`,
  );
  await f.sql.query(
    `insert into bridge_rights_grants(id,title_id,grant_type,territories,languages,media,window_start,window_end,exclusivity,evidence,status,created_by)
     values ('${grantId}','${SOLO_TITLE_ID}','DISTRIBUTION','["WORLDWIDE"]'::jsonb,'["Malayalam"]'::jsonb,
       '["DIGITAL","CRAYONS_LOOP","TVOD"]'::jsonb,'2026-01-01T00:00:00.000Z','2031-01-01T00:00:00.000Z',
       'NON_EXCLUSIVE','${JSON.stringify(evidence).replaceAll("'", "''")}'::jsonb,'DRAFT','super-admin')`,
  );
  await f.sql.query(
    `insert into bridge_title_licenses(id,title_id,rights_grant_id,owner_user_id,status,scope,exclusivity,
       revenue_share_percent,term_years,effective_at,expires_at,agreement_version,created_by,
       requested_rights_model,requested_term_type,requested_third_party_distribution_policy,
       rights_owner_share_percent,distributor_share_percent)
     values ('${licenseId}','${SOLO_TITLE_ID}','${grantId}','owner','PENDING_OWNER_ACCEPTANCE',
       'DIGITAL_DISTRIBUTION','NON_EXCLUSIVE',80,5,'2026-01-01T00:00:00.000Z','2031-01-01T00:00:00.000Z',
       'jananam-digital-nonexclusive-tvod-80-20-v1','super-admin',
       'DIGITAL_NON_EXCLUSIVE','FIXED_TERM','BRIDGE_APPROVAL_REQUIRED',80,20)`,
  );
  await f.sql.query(
    `insert into bridge_creator_documents(id,document_type,file_name,status,verified_at,owner_user_id)
     values ('agreement-doc-1','DISTRIBUTION_AGREEMENT','agreement.pdf','VERIFIED',now(),'owner')`,
  );
  await f.sql.query(
    `insert into bridge_title_document_links(document_id,title_id,evidence_type)
     values ('agreement-doc-1','${SOLO_TITLE_ID}','DISTRIBUTION_AGREEMENT')`,
  );
  await f.sql.query(
    `insert into bridge_legal_evidence_reviews(title_id,source_kind,document_id,decision,reviewer_user_id)
     values ('${SOLO_TITLE_ID}','creator_document','agreement-doc-1','ACCEPTED_AS_EVIDENCE','super-admin')`,
  );
  await f.sql.query(
    `insert into bridge_creator_documents(id,document_type,file_name,status,verified_at,owner_user_id)
     values ('ownership-doc-1','OWNERSHIP_CHAIN_OF_TITLE','chain-of-title.pdf','VERIFIED',now(),'owner')`,
  );
  await f.sql.query(
    `insert into bridge_title_document_links(document_id,title_id,evidence_type)
     values ('ownership-doc-1','${SOLO_TITLE_ID}','OWNERSHIP_CHAIN_OF_TITLE')`,
  );
  await f.sql.query(
    `insert into bridge_legal_evidence_reviews(title_id,source_kind,document_id,decision,reviewer_user_id)
     values ('${SOLO_TITLE_ID}','creator_document','ownership-doc-1','ACCEPTED_AS_EVIDENCE','super-admin')`,
  );
  await f.sql.query(
    `update bridge_title_licenses set agreement_document_id='agreement-doc-1' where id='${licenseId}'`,
  );
  return { f, grantId, licenseId };
}
const soloEvidence = [
  {
    agreementReference: "agreement-123",
    ownershipReference: "ownership-123",
    commercialTerms: {
      rightsOwnerSharePct: 80,
      distributorSharePct: 20,
      exploitationModel: "TVOD",
      agreementVersion: "jananam-digital-nonexclusive-tvod-80-20-v1",
    },
  },
  { type: "OWNERSHIP_CHAIN_OF_TITLE", documentId: "ownership-doc-1" },
];

test("solo operator: Super Admin approves own owner-accepted licence with explicit legal confirmation", async () => {
  const { f, grantId, licenseId } = await soloLicenceFixture(soloEvidence);
  try {
    const superAdmin = { ...owner, userId: "super-admin", internalRole: "super_admin" as const };
    const note = "Executed agreement and chain of title reviewed";
    // Owner acceptance stays an external owner action, before any legal approval.
    await assert.rejects(
      f.sql.transaction((tx) =>
        f.approveLicense(tx, superAdmin, { licenseId, note, legalConfirmation: true }),
      ),
      /Owner acceptance is required/,
    );
    await f.sql.transaction((tx) =>
      f.acceptLicense(tx, owner, {
        licenseId,
        agreementVersion: "jananam-digital-nonexclusive-tvod-80-20-v1",
      }),
    );
    // Generic legal review must not approve a grant linked to a title
    // licence (it would leave the licence unapproved); dedicated path only.
    await assert.rejects(
      f.sql.transaction((tx) =>
        f.review(tx, superAdmin, {
          titleId: SOLO_TITLE_ID,
          stage: "LEGAL",
          decision: "APPROVE",
          note,
          grantId,
          legalConfirmation: true,
        }),
      ),
      /linked to a title licence/,
    );
    assert.equal(
      (await f.sql.query<{ status: string }>(
        `select status from bridge_rights_grants where id='${grantId}'`,
      ))[0].status,
      "DRAFT",
    );
    // No confirmation, no approval -- even for the Super Admin.
    await assert.rejects(
      f.sql.transaction((tx) => f.approveLicense(tx, superAdmin, { licenseId, note })),
    );
    // A non-Super-Admin internal role still cannot approve its own draft.
    await assert.rejects(
      f.sql.transaction((tx) =>
        f.approveLicense(
          tx,
          { ...superAdmin, internalRole: "legal_reviewer" as const },
          { licenseId, note, legalConfirmation: true },
        ),
      ),
      /Only the verified Super Admin may approve their own licence draft/,
    );
    // Ordinary creator/owner accounts cannot self-approve at all.
    await assert.rejects(
      f.sql.transaction((tx) =>
        f.approveLicense(tx, owner, { licenseId, note, legalConfirmation: true }),
      ),
      /Forbidden/,
    );
    const result = (await f.sql.transaction((tx) =>
      f.approveLicense(tx, superAdmin, { licenseId, note, legalConfirmation: true }),
    )) as { status: string };
    assert.equal(result.status, "APPROVED");
    assert.equal(
      (await f.sql.query<{ status: string }>(
        `select status from bridge_rights_grants where id='${grantId}'`,
      ))[0].status,
      "VALID",
    );
    const auditRows = await f.sql.query<{ metadata: string }>(
      "select metadata from bridge_audit_logs where action='license.digital_approved'",
    );
    assert.equal(auditRows.length, 1);
    assert.match(auditRows[0].metadata, /"actedAsRole":"legal_reviewer"/);
    assert.match(auditRows[0].metadata, /"sameOperator":true/);
    assert.match(auditRows[0].metadata, /"legalConfirmation":true/);
  } finally {
    await f.db.close();
  }
});

test("solo operator: legal approval still requires a genuine chain-of-title document", async () => {
  const { f, grantId, licenseId } = await soloLicenceFixture([
    { agreementReference: "agreement-123", commercialTerms: soloEvidence[0].commercialTerms },
  ]);
  try {
    const superAdmin = { ...owner, userId: "super-admin", internalRole: "super_admin" as const };
    await f.sql.transaction((tx) =>
      f.acceptLicense(tx, owner, {
        licenseId,
        agreementVersion: "jananam-digital-nonexclusive-tvod-80-20-v1",
      }),
    );
    // No chain-of-title document on file: references alone never approve.
    await f.sql.query(
      `delete from bridge_title_document_links where document_id='ownership-doc-1'`,
    );
    await assert.rejects(
      f.sql.transaction((tx) =>
        f.approveLicense(tx, superAdmin, {
          licenseId,
          note: "Executed agreement and chain of title reviewed",
          legalConfirmation: true,
        }),
      ),
      /Chain-of-title document is missing/,
    );
    assert.equal(
      (await f.sql.query<{ status: string }>(
        `select status from bridge_rights_grants where id='${grantId}'`,
      ))[0].status,
      "DRAFT",
    );
  } finally {
    await f.db.close();
  }
});

test("legal approve: one click auto-attaches verified agreement and chain-of-title evidence", async () => {
  const { f, grantId, licenseId } = await soloLicenceFixture([
    { commercialTerms: soloEvidence[0].commercialTerms },
  ]);
  try {
    const superAdmin = { ...owner, userId: "super-admin", internalRole: "super_admin" as const };
    await f.sql.transaction((tx) =>
      f.acceptLicense(tx, owner, {
        licenseId,
        agreementVersion: "jananam-digital-nonexclusive-tvod-80-20-v1",
      }),
    );
    const result = (await f.sql.transaction((tx) =>
      f.approveLicense(tx, superAdmin, {
        licenseId,
        note: "Executed agreement and chain of title reviewed",
        legalConfirmation: true,
      }),
    )) as { status: string };
    assert.equal(result.status, "APPROVED");
    const rows = await f.sql.query<{ status: string; evidence: string }>(
      `select status, evidence::text as evidence from bridge_rights_grants where id='${grantId}'`,
    );
    assert.equal(rows[0].status, "VALID");
    assert.match(rows[0].evidence, /agreement-doc-1/);
    assert.match(rows[0].evidence, /ownership-doc-1/);
  } finally {
    await f.db.close();
  }
});
