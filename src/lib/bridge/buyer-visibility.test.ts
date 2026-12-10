import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const migration = readFileSync(
  new URL("../../../migrations/20261210210000_fail_closed_buyer_visibility.sql", import.meta.url),
  "utf8",
);

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    create table public.bridge_titles(
      id text primary key, status text not null, language text,
      master_key text, poster_key text, owner_user_id text,
      owner_account_type text, owner_organization_id text
    );
    create table public.bridge_assets(
      id text primary key, title_id text, kind text, s3_key text, byte_size bigint
    );
    create table public.bridge_asset_versions(
      id text primary key, title_id text, s3_key text
    );
    create table public.bridge_qc_cases(
      id text primary key, title_id text, status text, asset_version_id text,
      reviewer_findings jsonb, reviewed_by text, reviewed_at timestamptz, created_at timestamptz default now()
    );
    create table public.bridge_rights_grants(
      id text primary key, title_id text, grant_type text, status text,
      territories jsonb, languages jsonb, media jsonb, window_start timestamptz,
      window_end timestamptz, evidence jsonb, created_by text
    );
    create table public.bridge_legal_cases(
      id text primary key, title_id text, status text, evidence jsonb,
      reviewed_by text, reviewed_at timestamptz, created_at timestamptz default now()
    );
    create table public.bridge_profiles(
      user_id text primary key, internal_role text, email_verified boolean
    );
    create table public.bridge_title_legal_reviewer_assignments(
      id text primary key, title_id text, reviewer_user_id text, status text, revoked_at timestamptz
    );
    create table public.bridge_organization_memberships(
      id text primary key, organization_id text, user_id text, status text
    );
    create table public.bridge_destination_packages(
      id text primary key, title_id text, destination text, rights_grant_id text,
      qc_case_id text, legal_case_id text, readiness_state text
    );
  `);
  await db.exec(migration);
  return db;
}

async function seedPublishable(db: PGlite, titleId: string) {
  const grantId = `grant-${titleId}`;
  const qcId = `qc-${titleId}`;
  const legalId = `legal-${titleId}`;
  const versionId = `version-${titleId}`;
  await db.query(
    `insert into public.bridge_titles(id,status,language,master_key,poster_key,owner_user_id,owner_account_type)
     values ($1,'PREPARING','Malayalam',$2,$3,'owner','independent_creator')`,
    [titleId, `master/${titleId}`, `poster/${titleId}`],
  );
  await db.query(
    `insert into public.bridge_assets values
      ($1,$2,'master',$3,100),($4,$2,'poster',$5,10)`,
    [`master-asset-${titleId}`, titleId, `master/${titleId}`, `poster-asset-${titleId}`, `poster/${titleId}`],
  );
  await db.query(
    `insert into public.bridge_asset_versions values ($1,$2,$3)`,
    [versionId, titleId, `master/${titleId}`],
  );
  await db.query(
    `insert into public.bridge_qc_cases(id,title_id,status,asset_version_id,reviewer_findings,reviewed_by,reviewed_at)
     values ($1,$2,'PASSED',$3,$4::jsonb,'qc-reviewer',now())`,
    [qcId, titleId, versionId, JSON.stringify([{ masterKey: `master/${titleId}`, posterKey: `poster/${titleId}` }])],
  );
  await db.query(
    `insert into public.bridge_rights_grants(id,title_id,grant_type,status,territories,languages,media,window_start,window_end,evidence,created_by)
     values ($1,$2,'DISTRIBUTION','VALID','["WORLDWIDE"]'::jsonb,'["Malayalam"]'::jsonb,
       '["CRAYONS_LOOP","TVOD"]'::jsonb,now()-interval '1 day',now()+interval '1 year',$3::jsonb,'licensing-admin')`,
    [grantId, titleId, JSON.stringify([{
      agreementReference: `agreement-${titleId}`,
      ownershipReference: `ownership-${titleId}`,
      commercialTerms: { rightsOwnerSharePct: 80, distributorSharePct: 20, exploitationModel: "TVOD" },
    }])],
  );
  await db.query(
    `insert into public.bridge_profiles(user_id,internal_role,email_verified)
     values ('legal-reviewer','legal_reviewer',true)
     on conflict (user_id) do update set internal_role=excluded.internal_role,email_verified=excluded.email_verified`,
  );
  await db.query(
    `insert into public.bridge_title_legal_reviewer_assignments(id,title_id,reviewer_user_id,status)
     values ($1,$2,'legal-reviewer','ACTIVE')`,
    [`assignment-${titleId}`, titleId],
  );
  await db.query(
    `insert into public.bridge_legal_cases(id,title_id,status,evidence,reviewed_by,reviewed_at)
     values ($1,$2,'APPROVED',$3::jsonb,'legal-reviewer',now())`,
    [legalId, titleId, JSON.stringify([{ grantId }])],
  );
  await db.query(
    `insert into public.bridge_title_gate_certifications(title_id,ott_preparation_status,packaging_status,curation_status,delivery_status)
     values ($1,'READY','COMPLETE','APPROVED','READY')`,
    [titleId],
  );
  await db.query(
    `insert into public.bridge_destination_packages(id,title_id,destination,rights_grant_id,qc_case_id,legal_case_id,readiness_state)
     values ($1,$2,'CRAYONS_LOOP',$3,$4,$5,'READY')`,
    [`package-${titleId}`, titleId, grantId, qcId, legalId],
  );
  await db.query(`update public.bridge_titles set status='LIVE_FOR_BUYERS' where id=$1`, [titleId]);
}

async function visible(db: PGlite, titleId: string) {
  const result = await db.query<{ visible: boolean }>(
    "select public.bridge_title_buyer_visibility($1) as visible",
    [titleId],
  );
  return result.rows[0]?.visible === true;
}

test("buyer visibility is title-specific; one fully cleared title does not expose another", async () => {
  const db = await fixture();
  try {
    await seedPublishable(db, "title-a");
    await seedPublishable(db, "title-b");
    await db.query("delete from public.bridge_destination_packages where title_id='title-b'");
    assert.equal(await visible(db, "title-a"), true);
    assert.equal(await visible(db, "title-b"), false);
  } finally {
    await db.close();
  }
});

test("legacy QC PASS without an exact current master asset version is blocked", async () => {
  const db = await fixture();
  try {
    await seedPublishable(db, "title-qc");
    await db.query("update public.bridge_qc_cases set asset_version_id=null where title_id='title-qc'");
    assert.equal(await visible(db, "title-qc"), false);
  } finally {
    await db.close();
  }
});

test("Super Admin or an unassigned identity cannot satisfy independent Legal approval", async () => {
  for (const mutation of [
    "update public.bridge_profiles set internal_role='super_admin' where user_id='legal-reviewer'",
    "update public.bridge_title_legal_reviewer_assignments set status='REVOKED', revoked_at=now() where title_id='title-legal'",
  ]) {
    const db = await fixture();
    try {
      await seedPublishable(db, "title-legal");
      await db.exec(mutation);
      assert.equal(await visible(db, "title-legal"), false);
    } finally {
      await db.close();
    }
  }
});

test("Legal approval must identify the exact grant and a reviewer distinct from its author", async () => {
  const db = await fixture();
  try {
    await seedPublishable(db, "title-grant");
    await db.query(
      "update public.bridge_legal_cases set evidence='[{\"grantId\":\"different-grant\"}]'::jsonb where title_id='title-grant'",
    );
    assert.equal(await visible(db, "title-grant"), false);
    await db.query(
      "update public.bridge_legal_cases set evidence='[{\"grantId\":\"grant-title-grant\"}]'::jsonb where title_id='title-grant'",
    );
    await db.query(
      "update public.bridge_rights_grants set created_by='legal-reviewer' where title_id='title-grant'",
    );
    assert.equal(await visible(db, "title-grant"), false);
  } finally {
    await db.close();
  }
});

test("destination package must reference the same rights, QC and Legal records", async () => {
  const db = await fixture();
  try {
    await seedPublishable(db, "title-package");
    await db.query(
      "update public.bridge_destination_packages set legal_case_id='other-legal' where title_id='title-package'",
    );
    assert.equal(await visible(db, "title-package"), false);
  } finally {
    await db.close();
  }
});
