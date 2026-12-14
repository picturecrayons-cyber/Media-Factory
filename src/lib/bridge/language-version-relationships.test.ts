import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";

test("language-version relationship schema enforces identity, ownership, language and acyclic links", async () => {
  const db = new PGlite();
  try {
    await db.exec(\`
      create table bridge_titles (
        id text primary key,
        name text not null,
        language text not null,
        original_language text,
        owner_user_id text not null,
        owner_account_type text not null,
        owner_organization_id text
      );
    \`);
    await db.exec(readFileSync("supabase/migrations/20261214150000_bridge_title_language_versions.sql", "utf8"));
    await db.exec(\`
      insert into bridge_titles values
        ('film-ml-original', 'Film Malayalam', 'Malayalam', 'Tamil', 'owner-1', 'studio', 'org-1'),
        ('film-te-version', 'Film Telugu', 'Telugu', 'Malayalam', 'owner-1', 'studio', 'org-1'),
        ('film-ta-version', 'Film Tamil', 'Tamil', 'Telugu', 'owner-1', 'studio', 'org-1'),
        ('other-owner-version', 'Other owner', 'Telugu', 'Malayalam', 'owner-2', 'studio', 'org-2');
    \`);
    await db.exec(\`
      insert into bridge_title_relationships
        (original_title_id, version_title_id, relationship_type, original_language, version_language, created_by)
      values ('film-ml-original','film-te-version','SAME_FILM_LANGUAGE_VERSION','Malayalam','Telugu','founder');
    \`);
    await db.exec(\`
      insert into bridge_title_relationships
        (original_title_id, version_title_id, relationship_type, original_language, version_language, created_by)
      values ('film-te-version','film-ta-version','SAME_FILM_LANGUAGE_VERSION','Telugu','Tamil','founder');
    \`);
    const rows = await db.query("select original_title_id, version_title_id from bridge_title_relationships");
    assert.equal(rows.rows.length, 2);
    await assert.rejects(db.exec(\`
      insert into bridge_title_relationships
        (original_title_id, version_title_id, relationship_type, original_language, version_language, created_by)
      values ('film-ml-original','film-ml-original','SAME_FILM_LANGUAGE_VERSION','Malayalam','Malayalam','founder');
    \`));
    await assert.rejects(db.exec(\`
      insert into bridge_title_relationships
        (original_title_id, version_title_id, relationship_type, original_language, version_language, created_by)
      values ('film-ml-original','other-owner-version','SAME_FILM_LANGUAGE_VERSION','Malayalam','Telugu','founder');
    \`));
    await assert.rejects(db.exec(\`
      insert into bridge_title_relationships
        (original_title_id, version_title_id, relationship_type, original_language, version_language, created_by)
      values ('film-ta-version','film-ml-original','SAME_FILM_LANGUAGE_VERSION','Tamil','Malayalam','founder');
    \`));
    await assert.rejects(db.exec(\`
      insert into bridge_title_relationships
        (original_title_id, version_title_id, relationship_type, original_language, version_language, created_by)
      values ('film-te-version','film-ml-original','SAME_FILM_LANGUAGE_VERSION','Telugu','Malayalam','founder');
    \`));
  } finally {
    await db.close();
  }
});
