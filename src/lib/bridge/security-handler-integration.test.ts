import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transpileModule, ModuleKind } from "typescript";
import { PGlite } from "@electric-sql/pglite";
import { z } from "zod";
import { Buffer } from "node:buffer";
import { assertInternalAal2 } from "../auth/assurance.ts";
import {
  ditManifestDigest,
  ditManifestTotals,
  normalizeDitFiles,
} from "./dit-manifest.ts";
import * as rbac from "./rbac.ts";

const organizationId = "11111111-1111-4111-8111-111111111111";
const userId = "studio-dit-user";
const manifest = {
  files: [{
    relativePath: "A001/C001/clip.mov",
    byteSize: 128,
    sha256: "a".repeat(64),
  }],
};

function createSql(pg: PGlite) {
  const sql = (async <T = Record<string, unknown>>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<T[]> => {
    let query = strings[0];
    values.forEach((_, index) => {
      query += `$${index + 1}${strings[index + 1]}`;
    });
    return (await pg.query<T>(query, values)).rows;
  }) as ((strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown[]>) & {
    query: <T = Record<string, unknown>>(query: string, params?: unknown[]) => Promise<T[]>;
    transaction: <T>(fn: (tx: ReturnType<typeof createSql>) => Promise<T>) => Promise<T>;
  };
  sql.query = async <T = Record<string, unknown>>(query: string, params: unknown[] = []) =>
    (await pg.query<T>(query, params)).rows;
  sql.transaction = async <T>(fn: (tx: ReturnType<typeof createSql>) => Promise<T>) =>
    pg.transaction(async (tx) => fn(createSql(tx as unknown as PGlite)));
  return sql;
}

async function buildCreateDitIngestSession() {
  const pg = new PGlite();
  await pg.waitReady;
  await pg.exec(`
    create table bridge_profiles (user_id text primary key, account_type text not null, organization_id uuid);
    create table bridge_organizations (id uuid primary key);
    create table bridge_organization_memberships (
      organization_id uuid not null,
      user_id text not null,
      membership_role text not null,
      status text not null
    );
    create table bridge_titles (
      id text primary key,
      name text not null,
      owner_user_id text,
      owner_account_type text not null,
      owner_organization_id uuid,
      submission_type text not null,
      record_classification text,
      merged_into_title_id text
    );
    create table bridge_dit_ingest_sessions (
      id uuid primary key,
      title_id text not null references bridge_titles(id),
      organization_id uuid not null references bridge_organizations(id),
      created_by text not null references bridge_profiles(user_id),
      camera_unit text not null,
      camera_label text not null,
      card_label text not null,
      shoot_date date not null,
      source_volume text not null,
      source_root text not null,
      source_manifest_sha256 char(64) not null,
      source_file_count integer not null,
      source_total_bytes bigint not null,
      status text not null,
      signoff_note text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      signed_off_at timestamptz
    );
    create table bridge_dit_ingest_files (
      session_id uuid not null references bridge_dit_ingest_sessions(id),
      relative_path text not null,
      byte_size bigint not null,
      sha256 char(64) not null,
      primary key (session_id, relative_path)
    );
    create table bridge_audit_logs (
      actor_user_id text not null,
      action text not null,
      entity_type text not null,
      entity_id text not null,
      metadata jsonb not null
    );
  `);
  await pg.query("insert into bridge_profiles(user_id,account_type,organization_id) values ($1,'studio',$2::uuid)", [userId, organizationId]);
  await pg.query("insert into bridge_organizations(id) values ($1::uuid)", [organizationId]);
  await pg.query(
    "insert into bridge_organization_memberships(organization_id,user_id,membership_role,status) values ($1::uuid,$2,'dit','active')",
    [organizationId, userId],
  );
  await pg.query(`
    insert into bridge_titles
      (id,name,owner_user_id,owner_account_type,owner_organization_id,submission_type,record_classification)
    values
      ('test-title','TEST fixture', $1, 'studio', $2::uuid, 'finished_film', 'TEST'),
      ('normal-title','Approved test fixture', $1, 'studio', $2::uuid, 'finished_film', 'PRODUCTION')
  `, [userId, organizationId]);

  const sql = createSql(pg);
  const actor = {
    userId,
    accountType: "studio",
    internalRole: null,
    organizationId,
    emailVerified: true,
  };
  const chain = () => {
    const builder = {
      middleware: () => builder,
      validator: () => builder,
      handler: (handler: unknown) => handler,
    };
    return builder;
  };
  const modules: Record<string, unknown> = {
    "@tanstack/react-start": {
      createServerFn: chain,
      createServerOnlyFn: (fn: unknown) => fn,
    },
    zod: { z },
    "@/lib/auth/middleware": { authMiddleware: {} },
    "@/lib/db": { getSql: async () => sql },
    "./session": { requireVerifiedActor: async () => actor },
    "./guards": { assertNotDevUser: () => undefined },
    "./dit-manifest": { normalizeDitFiles, ditManifestDigest, ditManifestTotals },
    "./dit-storage-policy": {
      getDitPrimaryStorageReadiness: () => ({
        ready: true,
        message: "Testing-only Primary storage configured",
      }),
    },
    "./rbac": rbac,
    "./oci-object-storage.server": {},
    "./env": {
      bridgeEnv: {
        ociTenancyOcid: () => "test-tenancy",
        ociUserOcid: () => "test-user",
        ociPrivateKey: () => "test-key",
        ociRegion: () => "ap-mumbai-1",
        ociBucket: () => "bridge-testing",
        ociPrimaryPrefix: () => "bridge-testing/",
        ociTestingScopeConfirmed: () => true,
      },
    },
    "node:crypto": { randomUUID: () => "22222222-2222-4222-8222-222222222222" },
  };
  const exports: Record<string, unknown> = {};
  const source = readFileSync(new URL("./dit-agent.ts", import.meta.url), "utf8");
  runInNewContext(
    transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS } }).outputText,
    {
      exports,
      Date,
      JSON,
      Set,
      Map,
      process: { env: { VERCEL_ENV: "preview", BRIDGE_DATABASE_TARGET: "staging" } },
      console,
      require: (name: string) => {
        assert.ok(name in modules, `Unexpected module import: ${name}`);
        return modules[name];
      },
    },
  );
  return {
    pg,
    handler: exports.createDitIngestSession as (args: {
      context: { userId: string };
      data: Record<string, unknown>;
    }) => Promise<unknown>,
  };
}

const validInput = {
  titleId: "test-title",
  cameraUnit: "A",
  cameraLabel: "Camera A",
  cardLabel: "Card 001",
  shootDate: "2026-12-03",
  sourceVolume: "CAM_A",
  sourceRoot: "A001",
  manifest,
};

test("actual DIT ingest handler rejects a TEST-classified title without inserting a session", async () => {
  const fixture = await buildCreateDitIngestSession();
  try {
    await assert.rejects(
      fixture.handler({
        context: { userId },
        data: validInput,
      }),
      /Finished film was not found in the active Studio organization/,
    );
    const sessions = await fixture.pg.query("select id from bridge_dit_ingest_sessions");
    const files = await fixture.pg.query("select session_id from bridge_dit_ingest_files");
    assert.equal(sessions.rows.length, 0, "TEST title must not create a DIT ingest session");
    assert.equal(files.rows.length, 0, "TEST title must not create ingest-file rows");
  } finally {
    await fixture.pg.close();
  }
});

test("actual DIT ingest handler accepts an eligible non-TEST Studio title as a positive control", async () => {
  const fixture = await buildCreateDitIngestSession();
  try {
    const result = await fixture.handler({
      context: { userId },
      data: { ...validInput, titleId: "normal-title" },
    }) as { sessionId: string; titleName: string; fileCount: number };
    assert.equal(result.titleName, "Approved test fixture");
    assert.equal(result.fileCount, 1);
    const sessions = await fixture.pg.query<{ id: string; title_id: string }>("select id,title_id from bridge_dit_ingest_sessions");
    const files = await fixture.pg.query<{ session_id: string; relative_path: string }>("select session_id,relative_path from bridge_dit_ingest_files");
    assert.equal(sessions.rows.length, 1);
    assert.equal(sessions.rows[0].title_id, "normal-title");
    assert.equal(files.rows.length, 1);
    assert.equal(files.rows[0].relative_path, "A001/C001/clip.mov");
  } finally {
    await fixture.pg.close();
  }
});


function aalToken(aal: "aal1" | "aal2"): string {
  const payload = Buffer.from(JSON.stringify({ aal })).toString("base64url");
  return `header.${payload}.signature`;
}

function buildReviewAdminTitleHandler() {
  const queries: string[] = [];
  const sql = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    let query = strings[0];
    values.forEach((_, index) => {
      query += `$${index + 1}${strings[index + 1]}`;
    });
    queries.push(query);
    if (/select id, status from bridge_titles/i.test(query)) {
      return [{ id: "title-123", status: "PREPARING" }];
    }
    return [];
  };
  const actor = {
    userId: "super-admin-user",
    accountType: "studio",
    internalRole: "super_admin",
    emailVerified: true,
  };
  const chain = () => {
    const builder = {
      middleware: () => builder,
      validator: () => builder,
      handler: (handler: unknown) => handler,
    };
    return builder;
  };
  const modules: Record<string, unknown> = {
    "@tanstack/react-start": { createServerFn: chain },
    zod: { z },
    "@/lib/auth/middleware": { authMiddleware: {} },
    "../auth/assurance": { assertInternalAal2 },
    "@/lib/auth/assurance": { assertInternalAal2 },
    "@/lib/db": { getSql: async () => sql },
    "./session": { requireVerifiedActor: async () => actor },
    "./rbac": rbac,
    "./audit": { writeAudit: async () => undefined },
    "./guards": { assertNotDevUser: () => undefined },
  };
  const exports: Record<string, unknown> = {};
  const source = readFileSync(new URL("./admin-workstations.ts", import.meta.url), "utf8");
  runInNewContext(
    transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS } }).outputText,
    {
      exports,
      Date,
      JSON,
      console,
      require: (name: string) => {
        assert.ok(name in modules, `Unexpected module import: ${name}`);
        return modules[name];
      },
    },
  );
  return {
    handler: exports.reviewAdminTitle as (args: {
      context: { userId: string; bearerToken?: string };
      data: { titleId: string; decision: "ACCEPT"; notes?: string };
    }) => Promise<unknown>,
    queries,
  };
}

test("actual privileged title-review handler denies AAL1 before issuing SQL", async () => {
  const fixture = buildReviewAdminTitleHandler();
  await assert.rejects(
    fixture.handler({
      context: { userId: "super-admin-user", bearerToken: aalToken("aal1") },
      data: { titleId: "title-123", decision: "ACCEPT" },
    }),
    /MFA_REQUIRED/,
  );
  assert.equal(fixture.queries.length, 0, "AAL1 must be denied before any title query or write");
});

test("actual privileged title-review handler permits AAL2 and executes the authorized path", async () => {
  const fixture = buildReviewAdminTitleHandler();
  const result = await fixture.handler({
    context: { userId: "super-admin-user", bearerToken: aalToken("aal2") },
    data: { titleId: "title-123", decision: "ACCEPT", notes: "Verified in isolated integration test" },
  }) as { ok: boolean; status: string };
  assert.equal(result.ok, true);
  assert.equal(result.status, "QC_REVIEW");
  assert.ok(fixture.queries.some((query) => /update bridge_titles/i.test(query)));
  assert.ok(fixture.queries.some((query) => /insert into bridge_title_events/i.test(query)));
});
