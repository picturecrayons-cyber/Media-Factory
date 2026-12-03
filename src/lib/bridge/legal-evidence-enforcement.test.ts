import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";

const vaultMigration = readFileSync(
  "supabase/testing-migrations/20261129205417_bridge_legal_evidence_vault.sql",
  "utf8",
);
const migration = readFileSync(
  "supabase/testing-migrations/20261130111741_bridge_rights_evidence_vault_binding.sql",
  "utf8",
);
const publicationStatusMigration = readFileSync(
  "supabase/testing-migrations/20261130112408_bridge_loop_publication_status_normalization.sql",
  "utf8",
);
const rightsEvidencePrivilegeMigration = readFileSync(
  "supabase/testing-migrations/20261130112704_bridge_rights_evidence_privilege_hardening.sql",
  "utf8",
);
const legalDocumentPrivilegeMigration = readFileSync(
  "supabase/testing-migrations/20261130113003_bridge_legal_document_service_role_write_lockdown.sql",
  "utf8",
);

function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let start = 0;
  let index = 0;
  let singleQuoted = false;
  let doubleQuoted = false;
  let lineComment = false;
  let blockDepth = 0;
  let dollarTag: string | null = null;

  while (index < sql.length) {
    const current = sql[index]!;
    const next = sql[index + 1];

    if (lineComment) {
      if (current === "\n") lineComment = false;
      index += 1;
      continue;
    }
    if (blockDepth > 0) {
      if (current === "/" && next === "*") { blockDepth += 1; index += 2; continue; }
      if (current === "*" && next === "/") { blockDepth -= 1; index += 2; continue; }
      index += 1;
      continue;
    }
    if (dollarTag) {
      if (sql.startsWith(dollarTag, index)) {
        index += dollarTag.length;
        dollarTag = null;
      } else {
        index += 1;
      }
      continue;
    }
    if (singleQuoted) {
      if (current === "'" && next === "'") { index += 2; continue; }
      if (current === "'") singleQuoted = false;
      index += 1;
      continue;
    }
    if (doubleQuoted) {
      if (current === '"' && next === '"') { index += 2; continue; }
      if (current === '"') doubleQuoted = false;
      index += 1;
      continue;
    }
    if (current === "-" && next === "-") { lineComment = true; index += 2; continue; }
    if (current === "/" && next === "*") { blockDepth = 1; index += 2; continue; }
    if (current === "'") { singleQuoted = true; index += 1; continue; }
    if (current === '"') { doubleQuoted = true; index += 1; continue; }
    if (current === "$") {
      const closing = sql.indexOf("$", index + 1);
      if (closing >= 0) {
        const tagBody = sql.slice(index + 1, closing);
        if (tagBody === "" || /^[A-Za-z_][A-Za-z0-9_]*$/.test(tagBody)) {
          dollarTag = sql.slice(index, closing + 1);
          index += dollarTag.length;
          continue;
        }
      }
    }
    if (current === ";") {
      const statement = sql.slice(start, index).trim();
      if (statement) statements.push(statement);
      start = index + 1;
    }
    index += 1;
  }

  const tail = sql.slice(start).trim();
  if (tail) statements.push(tail);
  return statements;
}

async function execSqlScript(db: PGlite, sql: string) {
  const statements = splitSqlStatements(sql);
  for (const [index, statement] of statements.entries()) {
    try {
      // query() sends one complete statement; exec() reparses script text and
      // can split PL/pgSQL dollar-quoted bodies at their internal semicolons.
      await db.query(statement);
    } catch (error) {
      const summary = statement.replace(/\\s+/g, " ").slice(0, 180);
      throw new Error(
        `PGlite migration statement ${index + 1}/${statements.length} failed (${summary}): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    create schema private;
    create role anon;
    create role authenticated;
    create role service_role;
    create table public.bridge_profiles (
      user_id text primary key,
      email_verified boolean not null default false,
      internal_role text
    );
    create table public.bridge_titles (
      id text primary key,
      owner_user_id text not null,
      owner_organization_id uuid,
      status text not null
    );
    create table public.bridge_organization_memberships (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null,
      user_id text not null,
      membership_role text not null,
      status text not null
    );
    create table public.bridge_loop_publications (
      id text primary key,
      bridge_title_id text not null,
      rights_grant_id uuid,
      authorization_status text not null check (authorization_status in ('HOLD','AUTHORIZED','SUSPENDED','REVOKED','EXPIRED')),
      revoked_at timestamptz,
      updated_at timestamptz not null default now()
    );
    create table public.bridge_rights_grants (
      id uuid primary key,
      title_id text not null,
      status text not null,
      created_by text not null default 'grant-owner',
      created_at timestamptz not null default now()
    );
    create table public.bridge_asset_versions (
      id uuid primary key,
      title_id text not null,
      asset_group text not null,
      asset_type text not null,
      version integer not null,
      s3_key text not null,
      checksum_sha256 text,
      byte_size bigint,
      processing_state text not null,
      created_by text not null
    );
    create table public.bridge_legal_cases (
      id uuid primary key default gen_random_uuid(),
      title_id text not null,
      rights_grant_id uuid,
      status text not null,
      reviewed_by text,
      reviewed_at timestamptz,
      evidence jsonb not null default '[]'::jsonb
    );
    create table public.bridge_rights_evidence (
      id uuid primary key default gen_random_uuid(),
      title_id text not null,
      rights_grant_id uuid not null,
      evidence_type text not null,
      asset_version_id uuid not null default gen_random_uuid(),
      checksum_sha256 char(64) not null default repeat('a',64),
      submitted_by text not null,
      status text not null,
      reviewed_by text,
      reviewed_at timestamptz,
      review_note text,
      created_at timestamptz not null default now()
    );
  `);
  await execSqlScript(db, vaultMigration);
  await execSqlScript(db, migration);
  await execSqlScript(db, publicationStatusMigration);
  await execSqlScript(db, rightsEvidencePrivilegeMigration);
  await execSqlScript(db, legalDocumentPrivilegeMigration);
  await db.query("insert into public.bridge_profiles(user_id,email_verified,internal_role) values ('legal-reviewer',true,'legal_reviewer'),('unverified-reviewer',false,'legal_reviewer'),('ordinary-admin',true,'admin'),('grant-owner',true,'studio'),('title-owner',true,null),('same-user',true,'legal_reviewer'),('upload-service',true,'super_admin')");
  const titleId = "title-test-001";
  const grantId = randomUUID();
  await db.query("insert into public.bridge_titles(id,owner_user_id,status) values ($1,'title-owner','RIGHTS_REVIEW')",[titleId]);
  await db.query("insert into public.bridge_rights_grants(id,title_id,status) values ($1,$2,'DRAFT')",[grantId,titleId]);
  return {db,titleId,grantId};
}

async function verifiedDocument(db: PGlite, titleId: string, grantId: string, submittedBy: string, docType: string) {
  const docId = randomUUID();
  const objectKey = `bridge/private-legal-evidence/${titleId}/${grantId}/${docId}-signed.pdf`;
  await db.query(`
    insert into public.bridge_legal_evidence_documents
      (id,title_id,rights_grant_id,submitted_by,document_type,file_name,object_key,
       content_type,expected_byte_size,status)
    values ($1,$2,$3,$4,$5,'signed.pdf',$6,'application/pdf',128,'PENDING_UPLOAD')
  `,[docId,titleId,grantId,submittedBy,docType,objectKey]);
  await db.query(`
    update public.bridge_legal_evidence_documents
    set object_key=object_key || '.verified/' || id::text,
        byte_size=128,etag='etag-verified',status='UPLOAD_VERIFIED',
        confirmed_by=$2,verified_at=now(),checksum_sha256=repeat('a',64)
    where id=$1
  `,[docId,submittedBy]);
  return docId;
}

async function addLegalReviewEvent(db: PGlite, titleId: string, grantId: string) {
  await db.query(`
    insert into public.bridge_legal_review_events(title_id,grant_id,reviewer_user_id,decision,reviewer_note)
    values ($1,$2,'legal-reviewer','APPROVE','Independent legal review accepted')
  `,[titleId,grantId]);
}

async function addEvidence(db: PGlite, titleId: string, grantId: string, type: string, docType: string, reviewer="legal-reviewer", submittedBy="title-owner") {
  const docId = await verifiedDocument(db,titleId,grantId,submittedBy,docType);
  const docs = await db.query<{object_key:string;byte_size:number;checksum_sha256:string}>(
    "select object_key,byte_size,checksum_sha256 from public.bridge_legal_evidence_documents where id=$1",[docId],
  );
  const assetId = randomUUID();
  const assetType = `LEGAL_EVIDENCE_${type}`;
  await db.query(`
    insert into public.bridge_asset_versions
      (id,title_id,asset_group,asset_type,version,s3_key,checksum_sha256,byte_size,processing_state,created_by)
    values ($1,$2,'DOCUMENT',$3,1,$4,$5,$6,'PASSED',$7)
  `,[assetId,titleId,assetType,docs.rows[0]!.object_key,docs.rows[0]!.checksum_sha256,docs.rows[0]!.byte_size,reviewer]);
  await db.query(`
    insert into public.bridge_rights_evidence
      (title_id,rights_grant_id,evidence_type,asset_version_id,checksum_sha256,submitted_by,status,reviewed_by,reviewed_at,review_note,legal_evidence_document_id)
    values ($1,$2,$3,$4,$5,$6,'VERIFIED',$7,now(),'Independent Legal evidence review accepted',$8)
  `,[titleId,grantId,type,assetId,docs.rows[0]!.checksum_sha256,submittedBy,reviewer,docId]);
}

async function approveCase(db: PGlite, titleId: string, grantId: string, reviewer="legal-reviewer") {
  await db.query(`insert into public.bridge_legal_review_events(title_id,grant_id,reviewer_user_id,decision,reviewer_note)
    values ($1,$2,$3,'APPROVE','Independent legal review approved')`,[titleId,grantId,reviewer]);
  await db.query(`insert into public.bridge_legal_cases(title_id,rights_grant_id,status,reviewed_by,reviewed_at)
    values ($1,$2,'APPROVED',$3,now())`,[titleId,grantId,reviewer]);
}

test("the server postgres role can execute the evidence predicate while API roles cannot", async () => {
  const {db}=await fixture();
  const result=await db.query<{postgres_can:boolean;authenticated_can:boolean;service_role_can:boolean;private_usage:boolean;service_private_usage:boolean}>(`
    select
      has_function_privilege('postgres','public.bridge_has_verified_grant_evidence(text,uuid)','EXECUTE') as postgres_can,
      has_function_privilege('authenticated','public.bridge_has_verified_grant_evidence(text,uuid)','EXECUTE') as authenticated_can,
      has_function_privilege('service_role','public.bridge_has_verified_grant_evidence(text,uuid)','EXECUTE') as service_role_can,
      has_schema_privilege('postgres','private','USAGE') as private_usage,
      has_schema_privilege('service_role','private','USAGE') as service_private_usage
  `);
  assert.equal(result.rows[0]!.postgres_can,true);
  assert.equal(result.rows[0]!.authenticated_can,false);
  assert.equal(result.rows[0]!.service_role_can,false);
  assert.equal(result.rows[0]!.private_usage,true);
  assert.equal(result.rows[0]!.service_private_usage,false);
  await db.close();
});

test("direct insertion cannot manufacture an already verified upload", async () => {
  const {db,titleId,grantId}=await fixture();
  await assert.rejects(
    db.query(`insert into public.bridge_legal_evidence_documents
      (title_id,rights_grant_id,submitted_by,document_type,file_name,object_key,content_type,
       expected_byte_size,byte_size,etag,status,confirmed_by,verified_at,checksum_sha256)
      values ($1,$2,'title-owner','DISTRIBUTION_AGREEMENT','signed.pdf','private/fake.pdf',
        'application/pdf',128,128,'fake-etag','UPLOAD_VERIFIED','upload-service',now(),repeat('a',64))`,
      [titleId,grantId]),
    /grant-bound pending upload/,
  );
  await db.close();
});

test("a verified but unrelated account cannot upload evidence for another owner's title", async () => {
  const {db,titleId,grantId}=await fixture();
  await assert.rejects(
    verifiedDocument(db,titleId,grantId,"ordinary-admin","DISTRIBUTION_AGREEMENT"),
    /verified title owner or active Studio owner\/admin/,
  );
  await db.close();
});

test("ordinary and unverified accounts cannot create accepted legal review evidence", async () => {
  const {db,titleId,grantId}=await fixture();
  await assert.rejects(
    addEvidence(db,titleId,grantId,"EXECUTED_AGREEMENT","DISTRIBUTION_AGREEMENT","ordinary-admin"),
    /independent, verified Legal Reviewer/,
  );
  await assert.rejects(
    addEvidence(db,titleId,grantId,"EXECUTED_AGREEMENT","DISTRIBUTION_AGREEMENT","unverified-reviewer"),
    /independent, verified Legal Reviewer/,
  );
  await db.close();
});

test("service role is read-only for verification and legal review records", async () => {
  const {db}=await fixture();
  const privileges=await db.query<{
    docs_select:boolean; docs_insert:boolean; docs_update:boolean; docs_delete:boolean; docs_truncate:boolean;
    evidence_select:boolean; evidence_insert:boolean; evidence_update:boolean; evidence_delete:boolean; evidence_truncate:boolean;
    review_select:boolean; review_insert:boolean; review_update:boolean; review_delete:boolean; review_truncate:boolean;
  }>(`select
    has_table_privilege('service_role','public.bridge_legal_evidence_documents','SELECT') as docs_select,
    has_table_privilege('service_role','public.bridge_legal_evidence_documents','INSERT') as docs_insert,
    has_table_privilege('service_role','public.bridge_legal_evidence_documents','UPDATE') as docs_update,
    has_table_privilege('service_role','public.bridge_legal_evidence_documents','DELETE') as docs_delete,
    has_table_privilege('service_role','public.bridge_legal_evidence_documents','TRUNCATE') as docs_truncate,
    has_table_privilege('service_role','public.bridge_rights_evidence','SELECT') as evidence_select,
    has_table_privilege('service_role','public.bridge_rights_evidence','INSERT') as evidence_insert,
    has_table_privilege('service_role','public.bridge_rights_evidence','UPDATE') as evidence_update,
    has_table_privilege('service_role','public.bridge_rights_evidence','DELETE') as evidence_delete,
    has_table_privilege('service_role','public.bridge_rights_evidence','TRUNCATE') as evidence_truncate,
    has_table_privilege('service_role','public.bridge_legal_review_events','SELECT') as review_select,
    has_table_privilege('service_role','public.bridge_legal_review_events','INSERT') as review_insert,
    has_table_privilege('service_role','public.bridge_legal_review_events','UPDATE') as review_update,
    has_table_privilege('service_role','public.bridge_legal_review_events','DELETE') as review_delete,
    has_table_privilege('service_role','public.bridge_legal_review_events','TRUNCATE') as review_truncate`);
  assert.deepEqual(privileges.rows[0],{
    docs_select:true,docs_insert:true,docs_update:false,docs_delete:false,docs_truncate:false,
    evidence_select:true,evidence_insert:false,evidence_update:false,evidence_delete:false,evidence_truncate:false,
    review_select:true,review_insert:false,review_update:false,review_delete:false,review_truncate:false,
  });
  await db.close();
});

test("verified rights evidence cannot be mutated or deleted", async () => {
  const {db,titleId,grantId}=await fixture();
  await addEvidence(db,titleId,grantId,"EXECUTED_AGREEMENT","DISTRIBUTION_AGREEMENT");
  await assert.rejects(
    db.query("update public.bridge_rights_evidence set review_note='changed review note' where title_id=$1",[titleId]),
    /Reviewed rights evidence is immutable/,
  );
  await assert.rejects(
    db.query("delete from public.bridge_rights_evidence where title_id=$1",[titleId]),
    /append-only/,
  );
  await db.close();
});

test("direct INSERT cannot create an already-valid rights grant", async () => {
  const {db,titleId}=await fixture();
  await assert.rejects(
    db.query(`insert into public.bridge_rights_grants(id,title_id,status,created_by)
      values (gen_random_uuid(),$1,'VALID','grant-owner')`,[titleId]),
    /Rights grant does not belong to this title|Latest verified legal evidence is missing or invalid/,
  );
  await db.close();
});

test("direct INSERT cannot create a LICENSING_READY title", async () => {
  const {db}=await fixture();
  await assert.rejects(
    db.query(`insert into public.bridge_titles(id,owner_user_id,status)
      values ('forged-ready-title','title-owner','LICENSING_READY')`),
    /LICENSING_READY requires an exact valid grant, approved Legal case and immutable review event/,
  );
  await db.close();
});

test("rights approval is rejected when mandatory evidence is missing", async () => {
  const {db,titleId,grantId}=await fixture();
  await assert.rejects(
    db.query(`insert into public.bridge_legal_cases(title_id,rights_grant_id,status,reviewed_by,reviewed_at)
      values ($1,$2,'APPROVED','legal-reviewer',now())`,[titleId,grantId]),
    /Latest verified legal evidence is missing or invalid/,
  );
  await db.close();
});

test("only exact-grant, independently reviewed evidence permits approval", async () => {
  const {db,titleId,grantId}=await fixture();
  await addEvidence(db,titleId,grantId,"EXECUTED_AGREEMENT","DISTRIBUTION_AGREEMENT");
  await addEvidence(db,titleId,grantId,"OWNERSHIP_CHAIN","CHAIN_OF_TITLE");
  await addEvidence(db,titleId,grantId,"SIGNATORY_AUTHORITY","AUTHORIZATION_LETTER");
  await approveCase(db,titleId,grantId);
  await db.query("update public.bridge_rights_grants set status='VALID' where id=$1",[grantId]);
  await db.query("update public.bridge_titles set status='LICENSING_READY' where id=$1",[titleId]);
  const rows=await db.query<{status:string}>("select status from public.bridge_titles where id=$1",[titleId]);
  assert.equal(rows.rows[0]?.status,"LICENSING_READY");
  await db.close();
});

test("self-review cannot verify rights evidence", async () => {
  const {db,titleId,grantId}=await fixture();
  await db.query("update public.bridge_titles set owner_user_id='same-user' where id=$1",[titleId]);
  await assert.rejects(
    addEvidence(db,titleId,grantId,"EXECUTED_AGREEMENT","DISTRIBUTION_AGREEMENT","same-user","same-user"),
    /independent, verified Legal Reviewer/,
  );
  await db.close();
});

test("a vault document from another grant cannot be bound to the rights review", async () => {
  const {db,titleId,grantId}=await fixture();
  const otherGrant=randomUUID();
  await db.query("insert into public.bridge_rights_grants(id,title_id,status) values ($1,$2,'DRAFT')",[otherGrant,titleId]);
  const docId=await verifiedDocument(db,titleId,otherGrant,"title-owner","DISTRIBUTION_AGREEMENT");
  await assert.rejects(
    db.query(`insert into public.bridge_rights_evidence
      (title_id,rights_grant_id,evidence_type,submitted_by,status,reviewed_by,reviewed_at,legal_evidence_document_id)
      values ($1,$2,'EXECUTED_AGREEMENT','title-owner','VERIFIED','legal-reviewer',now(),$3)`,
      [titleId,grantId,docId]),
    /same title and grant/,
  );
  await db.close();
});

test("a vault document from another title cannot be bound to this title's grant", async () => {
  const {db,titleId,grantId}=await fixture();
  const otherTitleId="title-test-002";
  const otherGrantId=randomUUID();
  await db.query("insert into public.bridge_titles(id,owner_user_id,status) values ($1,'title-owner','RIGHTS_REVIEW')",[otherTitleId]);
  await db.query("insert into public.bridge_rights_grants(id,title_id,status) values ($1,$2,'DRAFT')",[otherGrantId,otherTitleId]);
  const docId=await verifiedDocument(db,otherTitleId,otherGrantId,"title-owner","DISTRIBUTION_AGREEMENT");
  await assert.rejects(
    db.query(`insert into public.bridge_rights_evidence
      (title_id,rights_grant_id,evidence_type,submitted_by,status,reviewed_by,reviewed_at,legal_evidence_document_id)
      values ($1,$2,'EXECUTED_AGREEMENT','title-owner','VERIFIED','legal-reviewer',now(),$3)`,
      [titleId,grantId,docId]),
    /same title and grant/,
  );
  await db.close();
});

test("privileged grant activation is rejected without an approved matching legal case", async () => {
  const {db,titleId,grantId}=await fixture();
  await assert.rejects(
    db.query("update public.bridge_rights_grants set status='VALID' where id=$1",[grantId]),
    /Latest verified legal evidence is missing or invalid/,
  );
  await db.close();
});

test("Loop publication is rejected without the exact currently verified rights grant", async () => {
  const {db,titleId,grantId}=await fixture();
  await assert.rejects(
    db.query(`insert into public.bridge_loop_publications(id,bridge_title_id,rights_grant_id,authorization_status)
      values ('pub-1',$1,$2,'AUTHORIZED')`,[titleId,grantId]),
    /Latest verified legal evidence is missing or invalid/,
  );
  await db.close();
});

test("revoking a rights grant automatically revokes its Loop publication", async () => {
  const {db,titleId,grantId}=await fixture();
  await addEvidence(db,titleId,grantId,"EXECUTED_AGREEMENT","DISTRIBUTION_AGREEMENT");
  await addEvidence(db,titleId,grantId,"OWNERSHIP_CHAIN","CHAIN_OF_TITLE");
  await addEvidence(db,titleId,grantId,"SIGNATORY_AUTHORITY","AUTHORIZATION_LETTER");
  await approveCase(db,titleId,grantId);
  await db.query("update public.bridge_rights_grants set status='VALID' where id=$1",[grantId]);
  await db.query(`insert into public.bridge_loop_publications(id,bridge_title_id,rights_grant_id,authorization_status)
    values ('pub-2',$1,$2,'AUTHORIZED')`,[titleId,grantId]);
  await db.query("update public.bridge_rights_grants set status='REVOKED' where id=$1",[grantId]);
  const rows=await db.query<{authorization_status:string;revoked_at:string|null}>(
    "select authorization_status,revoked_at from public.bridge_loop_publications where id='pub-2'",
  );
  assert.equal(rows.rows[0]?.authorization_status,"REVOKED");
  assert.ok(rows.rows[0]?.revoked_at);
  await db.close();
});

test("a newer rejected review of the same document invalidates its earlier acceptance", async () => {
  const {db,titleId,grantId}=await fixture();
  await addEvidence(db,titleId,grantId,"EXECUTED_AGREEMENT","DISTRIBUTION_AGREEMENT");
  const evidence=await db.query<{asset_version_id:string;legal_evidence_document_id:string;checksum_sha256:string;submitted_by:string}>(
    "select asset_version_id,legal_evidence_document_id,checksum_sha256,submitted_by from public.bridge_rights_evidence where title_id=$1",
    [titleId],
  );
  const asset=await db.query<{s3_key:string;byte_size:number;asset_type:string}>(
    "select s3_key,byte_size,asset_type from public.bridge_asset_versions where id=$1",
    [evidence.rows[0]!.asset_version_id],
  );
  const rejectedAssetId=randomUUID();
  await db.query(`insert into public.bridge_asset_versions
    (id,title_id,asset_group,asset_type,version,s3_key,checksum_sha256,byte_size,processing_state,created_by)
    values ($1,$2,'DOCUMENT',$3,2,$4,$5,$6,'PASSED','legal-reviewer')`,
    [rejectedAssetId,titleId,asset.rows[0]!.asset_type,asset.rows[0]!.s3_key,evidence.rows[0]!.checksum_sha256,asset.rows[0]!.byte_size]);
  await db.query(`insert into public.bridge_rights_evidence
    (title_id,rights_grant_id,evidence_type,asset_version_id,checksum_sha256,submitted_by,status,reviewed_by,reviewed_at,review_note,legal_evidence_document_id,created_at)
    values ($1,$2,'EXECUTED_AGREEMENT',$3,$4,$5,'REJECTED','legal-reviewer',now(),'Rejected latest legal review',$6,now()+interval '1 second')`,
    [titleId,grantId,rejectedAssetId,evidence.rows[0]!.checksum_sha256,evidence.rows[0]!.submitted_by,evidence.rows[0]!.legal_evidence_document_id]);
  await assert.rejects(
    db.query(`insert into public.bridge_legal_review_events(title_id,grant_id,reviewer_user_id,decision,reviewer_note)
      values ($1,$2,'legal-reviewer','APPROVE','Independent legal review accepted')`,[titleId,grantId]),
    /Latest verified legal evidence is missing or invalid/,
  );
  await db.close();
});

test("a newer pending replacement blocks an older verified agreement", async () => {
  const {db,titleId,grantId}=await fixture();
  await addEvidence(db,titleId,grantId,"EXECUTED_AGREEMENT","DISTRIBUTION_AGREEMENT");
  await addEvidence(db,titleId,grantId,"OWNERSHIP_CHAIN","CHAIN_OF_TITLE");
  await addEvidence(db,titleId,grantId,"SIGNATORY_AUTHORITY","AUTHORIZATION_LETTER");
  await db.query(`insert into public.bridge_legal_evidence_documents
    (title_id,rights_grant_id,submitted_by,document_type,file_name,object_key,content_type,expected_byte_size,status)
    values ($1,$2,'title-owner','DISTRIBUTION_AGREEMENT','replacement.pdf','private/pending.pdf','application/pdf',256,'PENDING_UPLOAD')`,
    [titleId,grantId]);
  await assert.rejects(approveCase(db,titleId,grantId),/Latest verified legal evidence is missing or invalid/);
  await db.close();
});

test("a newer rejected replacement blocks an older verified chain-of-title", async () => {
  const {db,titleId,grantId}=await fixture();
  await addEvidence(db,titleId,grantId,"EXECUTED_AGREEMENT","DISTRIBUTION_AGREEMENT");
  await addEvidence(db,titleId,grantId,"OWNERSHIP_CHAIN","CHAIN_OF_TITLE");
  await addEvidence(db,titleId,grantId,"SIGNATORY_AUTHORITY","AUTHORIZATION_LETTER");
  await db.query(`insert into public.bridge_legal_evidence_documents
    (title_id,rights_grant_id,submitted_by,document_type,file_name,object_key,content_type,expected_byte_size,status)
    values ($1,$2,'title-owner','CHAIN_OF_TITLE','replacement.pdf','private/rejected.pdf','application/pdf',256,'PENDING_UPLOAD')`,
    [titleId,grantId]);
  await db.query(`update public.bridge_legal_evidence_documents set status='UPLOAD_REJECTED' where object_key='private/rejected.pdf'`);
  await assert.rejects(approveCase(db,titleId,grantId),/Latest verified legal evidence is missing or invalid/);
  await db.close();
});

test("grant creator cannot submit a Legal approval event for their own grant", async () => {
  const {db,titleId,grantId}=await fixture();
  await addEvidence(db,titleId,grantId,"EXECUTED_AGREEMENT","DISTRIBUTION_AGREEMENT");
  await addEvidence(db,titleId,grantId,"OWNERSHIP_CHAIN","CHAIN_OF_TITLE");
  await addEvidence(db,titleId,grantId,"SIGNATORY_AUTHORITY","AUTHORIZATION_LETTER");
  await assert.rejects(db.query(`insert into public.bridge_legal_review_events(title_id,grant_id,reviewer_user_id,decision,reviewer_note)
    values ($1,$2,'grant-owner','APPROVE','Self review attempt')`,[titleId,grantId]),/independent, verified Legal Reviewer/);
  await db.close();
});

test("ordinary Admin cannot create a privileged Legal review event directly", async () => {
  const {db,titleId,grantId}=await fixture();
  await assert.rejects(db.query(`insert into public.bridge_legal_review_events(title_id,grant_id,reviewer_user_id,decision,reviewer_note)
    values ($1,$2,'ordinary-admin','REJECT','Unauthorized reviewer attempt')`,[titleId,grantId]),/independent, verified Legal Reviewer/);
  await db.close();
});

test("an APPROVED legal case without its append-only review event is rejected", async () => {
  const {db,titleId,grantId}=await fixture();
  await addEvidence(db,titleId,grantId,"EXECUTED_AGREEMENT","DISTRIBUTION_AGREEMENT");
  await addEvidence(db,titleId,grantId,"OWNERSHIP_CHAIN","CHAIN_OF_TITLE");
  await addEvidence(db,titleId,grantId,"SIGNATORY_AUTHORITY","AUTHORIZATION_LETTER");
  await assert.rejects(db.query(`insert into public.bridge_legal_cases(title_id,rights_grant_id,status,reviewed_by,reviewed_at)
    values ($1,$2,'APPROVED','legal-reviewer',now())`,[titleId,grantId]),/independent, verified Legal review event/);
  await db.close();
});

test("verified vault document metadata cannot be mutated after sealing", async () => {
  const {db,titleId,grantId}=await fixture();
  const docId=await verifiedDocument(db,titleId,grantId,"title-owner","DISTRIBUTION_AGREEMENT");
  await assert.rejects(db.query("update public.bridge_legal_evidence_documents set object_key='private/tampered.pdf' where id=$1",[docId]),/metadata is immutable/);
  await db.close();
});
