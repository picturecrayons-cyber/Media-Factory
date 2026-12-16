import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";

test("language-version relationship schema enforces ownership, language, original anchor and unique version assignment", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table bridge_titles (
        id text primary key,
        name text not null,
        language text not null,
        original_language text,
        owner_user_id text not null,
        owner_account_type text not null,
        owner_organization_id text
      );
    `);
    await db.exec("create role anon; create role authenticated;");
    await db.exec(readFileSync("supabase/migrations/20261214150000_bridge_title_language_versions.sql", "utf8"));
    await db.exec(`
      insert into bridge_titles values
        ('film-ml-original', 'Film Malayalam', 'Malayalam', 'Malayalam', 'owner-1', 'studio', 'org-1'),
        ('film-ml-original-2', 'Other Malayalam title', 'Malayalam', 'Malayalam', 'owner-1', 'studio', 'org-1'),
        ('film-te-version', 'Film Telugu', 'Telugu', 'Malayalam', 'owner-1', 'studio', 'org-1'),
        ('film-ta-version', 'Film Tamil', 'Tamil', 'Malayalam', 'owner-1', 'studio', 'org-1'),
        ('other-owner-version', 'Other owner', 'Telugu', 'Malayalam', 'owner-2', 'studio', 'org-2');
    `);
    await db.exec(`
      insert into bridge_title_relationships
        (original_title_id, version_title_id, relationship_type, original_language, version_language, created_by)
      values ('film-ml-original','film-te-version','SAME_FILM_LANGUAGE_VERSION','Malayalam','Telugu','founder');
    `);
    await db.exec(`
      insert into bridge_title_relationships
        (original_title_id, version_title_id, relationship_type, original_language, version_language, created_by)
      values ('film-ml-original','film-ta-version','SAME_FILM_LANGUAGE_VERSION','Malayalam','Tamil','founder');
    `);
    const rows = await db.query("select original_title_id, version_title_id from bridge_title_relationships");
    assert.equal(rows.rows.length, 2);
    await assert.rejects(db.exec(`
      insert into bridge_title_relationships
        (original_title_id, version_title_id, relationship_type, original_language, version_language, created_by)
      values ('film-ml-original','film-ml-original','SAME_FILM_LANGUAGE_VERSION','Malayalam','Malayalam','founder');
    `));
    await assert.rejects(db.exec(`
      insert into bridge_title_relationships
        (original_title_id, version_title_id, relationship_type, original_language, version_language, created_by)
      values ('film-ml-original','other-owner-version','SAME_FILM_LANGUAGE_VERSION','Malayalam','Telugu','founder');
    `));
    await assert.rejects(db.exec(`
      insert into bridge_title_relationships
        (original_title_id, version_title_id, relationship_type, original_language, version_language, created_by)
      values ('film-te-version','film-ta-version','SAME_FILM_LANGUAGE_VERSION','Telugu','Tamil','founder');
    `));
    await assert.rejects(db.exec(`
      insert into bridge_title_relationships
        (original_title_id, version_title_id, relationship_type, original_language, version_language, created_by)
      values ('film-ml-original-2','film-te-version','SAME_FILM_LANGUAGE_VERSION','Malayalam','Telugu','founder');
    `));
  } finally {
    await db.close();
  }
});
