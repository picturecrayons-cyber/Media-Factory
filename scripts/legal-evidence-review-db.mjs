import pg from "pg";
import { randomUUID } from "node:crypto";

const connectionString =
  process.env.POSTGRES_URL_NON_POOLING ||
  process.env.POSTGRES_URL ||
  process.env.DATABASE_URL;
if (!connectionString) throw new Error("Disposable PostgreSQL connection string is required");

const client = new pg.Client({ connectionString });
await client.connect();
const ids = {
  owner: randomUUID(),
  legal: randomUUID(),
  uploader: randomUUID(),
  superAdmin: randomUUID(),
  title: "legal-review-test-" + randomUUID(),
  otherTitle: "legal-review-other-" + randomUUID(),
  asset: randomUUID(),
  selfAsset: randomUUID(),
  otherAsset: randomUUID(),
};

async function expectBlocked(label, sql, params) {
  await client.query("SAVEPOINT legal_review_case");
  let blocked = false;
  try {
    await client.query(sql, params);
  } catch (error) {
    blocked = true;
    await client.query("ROLLBACK TO SAVEPOINT legal_review_case");
    console.log(JSON.stringify({ test: label, blocked: true, code: error.code }));
  }
  await client.query("RELEASE SAVEPOINT legal_review_case");
  if (!blocked) throw new Error(label + ": expected database rejection, but statement succeeded");
}

try {
  await client.query("BEGIN");

  for (const [key, role] of [
    ["owner", null],
    ["legal", "legal_reviewer"],
    ["uploader", null],
    ["superAdmin", "super_admin"],
  ]) {
    const id = ids[key];
    const email = "legal-review-" + key + "-" + id + "@example.test";
    await client.query(
      `insert into "user" ("id","name","email","emailVerified")
       values ($1,'Legal review DB test',$2,true) on conflict ("id") do nothing`,
      [id, email],
    );
    await client.query("insert into auth.users(id) values ($1::uuid) on conflict(id) do nothing", [id]);
    await client.query(
      `insert into bridge_profiles(user_id,email,display_name,account_type,internal_role,email_verified)
       values ($1,$2,'Legal review DB test','independent_creator',$3,true)`,
      [id, email, role],
    );
  }

  await client.query(
    `insert into bridge_titles(id,slug,name,owner_user_id,owner_account_type,status)
     values ($1,$2,'Legal evidence DB test',$3,'independent_creator','DRAFT'),
            ($4,$5,'Legal evidence other title DB test',$3,'independent_creator','DRAFT')`,
    [ids.title, ids.title, ids.owner, ids.otherTitle, ids.otherTitle],
  );

  await client.query(
    `insert into bridge_production_assets(id,title_id,category,file_name,file_path,file_size,content_type,uploaded_by)
     values
       ($1,$2,'documents','valid-evidence.pdf','test-only/valid-evidence.pdf',128,'application/pdf',$3),
       ($4,$2,'documents','self-uploaded-evidence.pdf','test-only/self-uploaded-evidence.pdf',128,'application/pdf',$5),
       ($6,$7,'documents','other-title-evidence.pdf','test-only/other-title-evidence.pdf',128,'application/pdf',$3)`,
    [ids.asset, ids.title, ids.uploader, ids.selfAsset, ids.legal, ids.otherAsset, ids.otherTitle],
  );

  const valid = await client.query(
    `insert into bridge_legal_evidence_reviews
      (title_id,source_kind,document_id,decision,reason,reviewer_user_id,reviewer_role)
     values ($1,'production_asset',$2,'ACCEPTED_AS_EVIDENCE',
       'Independent review of test evidence',$3,'LEGAL') returning id`,
    [ids.title, ids.asset, ids.legal],
  );
  if (!valid.rows[0]?.id) throw new Error("Independent Legal Reviewer insert did not return a review id");
  console.log(JSON.stringify({ test: "independent_legal_reviewer_can_review_asset", passed: true }));

  await expectBlocked(
    "uploader_cannot_review_own_asset",
    `insert into bridge_legal_evidence_reviews
      (title_id,source_kind,document_id,decision,reason,reviewer_user_id,reviewer_role)
     values ($1,'production_asset',$2,'ACCEPTED_AS_EVIDENCE','Uploader self review denied',$3,'LEGAL')`,
    [ids.title, ids.selfAsset, ids.legal],
  );

  await expectBlocked(
    "super_admin_cannot_review_private_evidence",
    `insert into bridge_legal_evidence_reviews
      (title_id,source_kind,document_id,decision,reason,reviewer_user_id,reviewer_role)
     values ($1,'production_asset',$2,'ACCEPTED_AS_EVIDENCE','Super admin denied',$3,'LEGAL')`,
    [ids.title, ids.asset, ids.superAdmin],
  );

  await expectBlocked(
    "wrong_title_asset_reference_denied",
    `insert into bridge_legal_evidence_reviews
      (title_id,source_kind,document_id,decision,reason,reviewer_user_id,reviewer_role)
     values ($1,'production_asset',$2,'ACCEPTED_AS_EVIDENCE','Cross title denied',$3,'LEGAL')`,
    [ids.title, ids.otherAsset, ids.legal],
  );

  await expectBlocked(
    "review_history_update_denied",
    "update bridge_legal_evidence_reviews set reason='tampered review reason' where id=$1",
    [valid.rows[0].id],
  );

  await expectBlocked(
    "review_history_delete_denied",
    "delete from bridge_legal_evidence_reviews where id=$1",
    [valid.rows[0].id],
  );

  const title = await client.query("select status from bridge_titles where id=$1", [ids.title]);
  if (title.rows[0]?.status !== "DRAFT") throw new Error("Evidence review unexpectedly changed title lifecycle");
  const reviewCount = await client.query(
    "select count(*)::int as count from bridge_legal_evidence_reviews where title_id=$1",
    [ids.title],
  );
  if (reviewCount.rows[0]?.count !== 1) throw new Error("Unexpected review row count after rejected operations");

  console.log(JSON.stringify({
    test: "review_does_not_change_title_or_rights",
    passed: true,
    titleStatus: title.rows[0].status,
    persistedReviewRows: reviewCount.rows[0].count,
  }));
  console.log(JSON.stringify({ suite: "legal_evidence_review_db", status: "passed", assertions: 8 }));
} finally {
  await client.query("ROLLBACK");
  await client.end();
}
