#!/usr/bin/env node
/**
 * Exercise the four targeted Bridge RLS policies with synthetic identities.
 * Runs only against the disposable local Supabase database used by CI.
 * No hosted Supabase URL, credential, or Production data is accepted.
 */
import assert from "node:assert/strict";
import pg from "pg";

const { Client } = pg;
const connectionString = process.env.SUPABASE_REPLAY_DATABASE_URL?.trim();
if (!connectionString) throw new Error("SUPABASE_REPLAY_DATABASE_URL is required");

const url = new URL(connectionString);
if (
  !["postgres:", "postgresql:"].includes(url.protocol) ||
  !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
  url.port !== "55432" ||
  url.pathname !== "/postgres" ||
  decodeURIComponent(url.username) !== "postgres" ||
  url.search || url.hash
) {
  throw new Error("Authz smoke test is restricted to disposable local Supabase at localhost:55432/postgres");
}

const identities = {
  ownerA: "a1000000-0000-4000-8000-000000000001",
  ownerB: "b2000000-0000-4000-8000-000000000002",
  admin: "c3000000-0000-4000-8000-000000000003",
};
const titleA = "rbac-synthetic-title-owner-a";
const titleB = "rbac-synthetic-title-owner-b";

const client = new Client({ connectionString, connectionTimeoutMillis: 10000, application_name: "bridge-local-grant-authz-smoke" });

async function asIdentity(userId, work) {
  await client.query("RESET ROLE");
  await client.query("SET LOCAL ROLE authenticated");
  await client.query(
    "select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claim.role','authenticated',true), set_config('request.jwt.claims',$2,true)",
    [userId, JSON.stringify({ sub: userId, role: "authenticated", aud: "authenticated" })],
  );
  return work();
}

async function expectRlsDenied(work, label) {
  await client.query("SAVEPOINT expected_rls_denial");
  try {
    await work();
    assert.fail(label + " unexpectedly succeeded");
  } catch (error) {
    if (error.code !== "42501") throw error;
  } finally {
    await client.query("ROLLBACK TO SAVEPOINT expected_rls_denial");
    await client.query("RELEASE SAVEPOINT expected_rls_denial");
  }
}

async function main() {
  await client.connect();
  let transactionOpen = false;
  try {
    await client.query("BEGIN");
    transactionOpen = true;
    await client.query("SET LOCAL statement_timeout = '10s'");
    await client.query("SET LOCAL lock_timeout = '3s'");

    // All identities and records below are synthetic and transaction-scoped.
    for (const [key, userId] of Object.entries(identities)) {
      const email = `bridge-rbac-${key}@example.invalid`;
      await client.query(
        `insert into auth.users
          (id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
         values ($1::uuid, 'authenticated', 'authenticated', $2, '', now(), '{}'::jsonb, '{}'::jsonb)
         on conflict (id) do nothing`,
        [userId, email],
      );
      await client.query(
        `insert into public."user" ("id","name","email","emailVerified")
         values ($1,$2,$3,true) on conflict ("id") do nothing`,
        [userId, key, email],
      );
      await client.query(
        `insert into public.bridge_profiles (user_id,email,display_name,account_type,internal_role,email_verified)
         values ($1,$2,$3,'independent_creator',$4,true)
         on conflict (user_id) do nothing`,
        [userId, email, key, key === "admin" ? "admin" : null],
      );
      await client.query(
        `insert into public.bridge_loop_identity_links
          (bridge_user_id,auth_user_id,verification_method,verified_at,verified_by)
         values ($1,$2::uuid,'manual_documented_review',now(),'local-ci-synthetic-fixture')
         on conflict (bridge_user_id) do nothing`,
        [userId, userId],
      );
    }

    await client.query(
      `insert into public.bridge_titles (id,slug,name,owner_user_id,owner_account_type)
       values ($1,'rbac-owner-a','Synthetic owner A title',$2,'independent_creator'),
              ($3,'rbac-owner-b','Synthetic owner B title',$4,'independent_creator')
       on conflict (id) do nothing`,
      [titleA, identities.ownerA, titleB, identities.ownerB],
    );

    const assetA = "d4000000-0000-4000-8000-000000000004";
    await client.query(
      `insert into public.bridge_production_assets
        (id,title_id,category,file_name,file_path,file_size,content_type,uploaded_by)
       values ($1::uuid,$2,'documents','synthetic-a.pdf','local-test/a.pdf',10,'application/pdf',$3::uuid)
       on conflict (id) do nothing`,
      [assetA, titleA, identities.ownerA],
    );
    const prospectId = "e5000000-0000-4000-8000-000000000005";
    await client.query(
      "insert into public.bridge_buyer_prospects (id) values ($1::uuid) on conflict (id) do nothing",
      [prospectId],
    );
    const deliveryId = "f6000000-0000-4000-8000-000000000006";
    await client.query(
      `insert into public.bridge_delivery_jobs (id,title_id,job_type,status)
       values ($1::uuid,$2,'dubbing','requested') on conflict (id) do nothing`,
      [deliveryId, titleA],
    );
    const conceptAId = "a7000000-0000-4000-8000-000000000007";
    const conceptBId = "a8000000-0000-4000-8000-000000000008";
    await client.query(
      `insert into public.bridge_story_concept_submissions (id,title_id,logline)
       values ($1::uuid,$2,'Synthetic owner A concept'),($3::uuid,$4,'Synthetic owner B concept')
       on conflict (id) do nothing`,
      [conceptAId, titleA, conceptBId, titleB],
    );

    const grants = await client.query(`
      select
        has_table_privilege('anon','public.bridge_buyer_prospects','SELECT') as anon_buyer_select,
        has_table_privilege('anon','public.bridge_production_assets','SELECT') as anon_assets_select,
        has_table_privilege('anon','public.bridge_delivery_jobs','SELECT') as anon_delivery_select,
        has_table_privilege('anon','public.bridge_story_concept_submissions','SELECT') as anon_concept_select,
        has_table_privilege('authenticated','public.bridge_buyer_prospects','DELETE') as auth_buyer_delete,
        has_table_privilege('authenticated','public.bridge_delivery_jobs','DELETE') as auth_delivery_delete,
        has_table_privilege('authenticated','public.bridge_production_assets','DELETE') as auth_assets_delete,
        has_table_privilege('authenticated','public.bridge_story_concept_submissions','DELETE') as auth_concept_delete
    `);
    const acl = grants.rows[0];
    for (const key of ["anon_buyer_select","anon_assets_select","anon_delivery_select","anon_concept_select","auth_buyer_delete","auth_delivery_delete"]) {
      assert.equal(acl[key], false, key + " must be revoked");
    }
    assert.equal(acl.auth_assets_delete, true, "owner-scoped Production Assets DELETE must remain available");
    assert.equal(acl.auth_concept_delete, true, "authenticated Story/Concept owner CRUD must remain available");

    await asIdentity(identities.ownerA, async () => {
      const [assets, concepts, prospects, jobs] = await Promise.all([
        client.query("select id from public.bridge_production_assets"),
        client.query("select id from public.bridge_story_concept_submissions"),
        client.query("select id from public.bridge_buyer_prospects"),
        client.query("select id from public.bridge_delivery_jobs"),
      ]);
      assert.deepEqual(assets.rows.map((r) => r.id), [assetA], "owner A must see own Production Asset");
      assert.deepEqual(concepts.rows.map((r) => r.id), [conceptAId], "owner A must see only own Story/Concept submission");
      assert.equal(prospects.rowCount, 0, "creator must not see admin-only buyer prospects");
      assert.equal(jobs.rowCount, 0, "creator must not see internal-only Delivery Desk jobs");
      await expectRlsDenied(
        () => client.query(
          `insert into public.bridge_story_concept_submissions (title_id,logline)
           values ($1,'Unauthorized synthetic concept')`,
          [titleB],
        ),
        "non-owner Story/Concept INSERT",
      );
      await expectRlsDenied(
        () => client.query(
          "insert into public.bridge_buyer_prospects (id) values ($1::uuid)",
          ["a9000000-0000-4000-8000-000000000009"],
        ),
        "non-admin Buyer Prospects INSERT",
      );
      await expectRlsDenied(
        () => client.query(
          `insert into public.bridge_delivery_jobs (title_id,job_type,status)
           values ($1,'dubbing','requested')`,
          [titleA],
        ),
        "non-internal Delivery Desk INSERT",
      );
    });

    await asIdentity(identities.ownerB, async () => {
      const [assets, concepts, prospects, jobs] = await Promise.all([
        client.query("select id from public.bridge_production_assets"),
        client.query("select id from public.bridge_story_concept_submissions"),
        client.query("select id from public.bridge_buyer_prospects"),
        client.query("select id from public.bridge_delivery_jobs"),
      ]);
      assert.equal(assets.rowCount, 0, "other creator must not see owner A Production Asset");
      assert.deepEqual(concepts.rows.map((r) => r.id), [conceptBId], "other creator must see only own Story/Concept submission");
      assert.equal(prospects.rowCount, 0, "other creator must not see buyer prospects");
      assert.equal(jobs.rowCount, 0, "other creator must not see internal Delivery Desk jobs");
      const removed = await client.query("delete from public.bridge_production_assets where id=$1::uuid", [assetA]);
      assert.equal(removed.rowCount, 0, "other creator must not delete owner A Production Asset");
      const changed = await client.query(
        "update public.bridge_story_concept_submissions set logline='unauthorized overwrite' where id=$1::uuid",
        [conceptAId],
      );
      assert.equal(changed.rowCount, 0, "other creator must not update owner A Story/Concept submission");
    });

    await asIdentity(identities.ownerA, async () => {
      const removed = await client.query("delete from public.bridge_production_assets where id=$1::uuid", [assetA]);
      assert.equal(removed.rowCount, 1, "owner must retain DELETE on own Production Asset");
    });

    await asIdentity(identities.ownerA, async () => {
      const updated = await client.query(
        "update public.bridge_story_concept_submissions set logline='owner A updated synthetic concept' where id=$1::uuid returning id",
        [conceptAId],
      );
      assert.equal(updated.rowCount, 1, "owner must retain Story/Concept UPDATE");
      const removed = await client.query(
        "delete from public.bridge_story_concept_submissions where id=$1::uuid returning id",
        [conceptAId],
      );
      assert.equal(removed.rowCount, 1, "owner must retain Story/Concept DELETE");
    });

    await asIdentity(identities.admin, async () => {
      const prospects = await client.query("select id from public.bridge_buyer_prospects");
      const jobs = await client.query("select id from public.bridge_delivery_jobs");
      assert.deepEqual(prospects.rows.map((r) => r.id), [prospectId], "admin must retain buyer-prospect access");
      assert.deepEqual(jobs.rows.map((r) => r.id), [deliveryId], "internal admin must retain Delivery Desk access");
      const prospectUpdated = await client.query(
        "update public.bridge_buyer_prospects set id=$2::uuid where id=$1::uuid returning id",
        [prospectId, "b9000000-0000-4000-8000-000000000009"],
      );
      assert.equal(prospectUpdated.rowCount, 1, "admin must retain Buyer Prospects UPDATE");
      const jobUpdated = await client.query(
        "update public.bridge_delivery_jobs set status='in_progress' where id=$1::uuid returning id",
        [deliveryId],
      );
      assert.equal(jobUpdated.rowCount, 1, "internal admin must retain Delivery Desk UPDATE");
      const conceptUpdated = await client.query(
        "update public.bridge_story_concept_submissions set logline='owner A updated synthetic concept' where id=$1::uuid returning id",
        [conceptAId],
      );
      assert.equal(conceptUpdated.rowCount, 0, "admin must not bypass owner-only Story/Concept RLS");
      await expectRlsDenied(
        () => client.query("delete from public.bridge_delivery_jobs where id=$1::uuid", [deliveryId]),
        "Delivery Desk client DELETE",
      );
    });

    await client.query("RESET ROLE");
    await client.query("ROLLBACK");
    transactionOpen = false;
    console.log("PASS: authenticated synthetic JWT claims exercised under PostgreSQL authenticated role.");
    console.log("PASS: owner isolation verified for Production Assets and Story/Concept; cross-owner reads, inserts, updates and deletes denied.");
    console.log("PASS: Buyer Prospects and Delivery Desk remain restricted to admin/internal identities; allowed admin/internal updates verified.");
    console.log("PASS: targeted client grants verified; all synthetic users and records rolled back.");
  } finally {
    if (transactionOpen) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original failure */ }
    }
    await client.end();
  }
}

main().catch((error) => {
  console.error(`FAIL: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
