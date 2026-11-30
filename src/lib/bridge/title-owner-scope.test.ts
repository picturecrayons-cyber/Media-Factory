import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    create table bridge_titles (
      id text primary key,
      name text not null,
      owner_user_id text not null,
      owner_account_type text not null,
      owner_organization_id text,
      status text not null,
      updated_at timestamptz not null default now(),
      merged_into_title_id text
    );
    create table bridge_verified_title_owners (
      title_id text not null,
      owner_user_id text not null,
      owner_account_type text not null,
      owner_organization_id text,
      revoked_at timestamptz
    );
    create table bridge_organization_memberships (
      organization_id text not null,
      user_id text not null,
      status text not null
    );
    insert into bridge_titles (id, name, owner_user_id, owner_account_type, status)
      values ('canonical-malayalakkara', 'Malayalakkara Residency', 'crayons-owner', 'independent_creator', 'RIGHTS_REVIEW');
    insert into bridge_verified_title_owners
      (title_id, owner_user_id, owner_account_type, revoked_at)
      values ('canonical-malayalakkara', 'new-darsan-creator', 'independent_creator', null);
  `);
  return db;
}

async function listCreatorTitles(db: PGlite, userId: string) {
  return db.query(
    `select t.id, t.name, t.status
     from bridge_titles t
     where (
       t.owner_user_id = $1
       or exists (
         select 1 from bridge_verified_title_owners v
         where v.title_id = t.id
           and v.owner_user_id = $1
           and v.revoked_at is null
       )
     )
     and t.merged_into_title_id is null
     order by t.updated_at desc limit 200`,
    [userId],
  );
}

describe("verified title owner Creator scope", () => {
  it("returns a canonical title to its verified successor owner without changing legacy owner columns", async () => {
    const db = await fixture();
    try {
      const result = await listCreatorTitles(db, "new-darsan-creator");
      assert.deepEqual(result.rows.map((row) => row.id), ["canonical-malayalakkara"]);
      const legacy = await db.query(
        "select owner_user_id, status from bridge_titles where id = $1",
        ["canonical-malayalakkara"],
      );
      assert.equal(legacy.rows[0]?.owner_user_id, "crayons-owner");
      assert.equal(legacy.rows[0]?.status, "RIGHTS_REVIEW");
    } finally {
      await db.close();
    }
  });

  it("does not expose the title to an unrelated Creator", async () => {
    const db = await fixture();
    try {
      const result = await listCreatorTitles(db, "unrelated-creator");
      assert.equal(result.rows.length, 0);
    } finally {
      await db.close();
    }
  });

  it("stops successor-owner access immediately when the verified owner record is revoked", async () => {
    const db = await fixture();
    try {
      await db.exec("update bridge_verified_title_owners set revoked_at = now()");
      const result = await listCreatorTitles(db, "new-darsan-creator");
      assert.equal(result.rows.length, 0);
    } finally {
      await db.close();
    }
  });

  it("preserves access for the original recorded owner", async () => {
    const db = await fixture();
    try {
      const result = await listCreatorTitles(db, "crayons-owner");
      assert.deepEqual(result.rows.map((row) => row.id), ["canonical-malayalakkara"]);
    } finally {
      await db.close();
    }
  });

  it("does not return merged duplicate title records", async () => {
    const db = await fixture();
    try {
      await db.exec(`
        insert into bridge_titles (id, name, owner_user_id, owner_account_type, status, merged_into_title_id)
        values ('duplicate', 'Malayalakkara Residency duplicate', 'new-darsan-creator', 'independent_creator', 'RIGHTS_REVIEW', 'canonical-malayalakkara')
      `);
      const result = await listCreatorTitles(db, "new-darsan-creator");
      assert.deepEqual(result.rows.map((row) => row.id), ["canonical-malayalakkara"]);
    } finally {
      await db.close();
    }
  });
});
