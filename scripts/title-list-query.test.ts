import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "@/lib/db";
import { encodeTitleCursor, TITLE_PAGE_SIZE, type TitleCursor } from "../src/lib/bridge/title-pagination.ts";
import { listOwnedTitleRows } from "../src/lib/bridge/title-list-query.ts";

type TestTitle = {
  id: string;
  owner_user_id: string;
  owner_account_type: string;
  owner_organization_id: string | null;
  created_at: string | Date;
  created_at_cursor?: string;
};

function makeSql(db: PGlite): Sql {
  const tag = async <T>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T[]> => {
    let query = strings[0] ?? "";
    for (let index = 0; index < values.length; index += 1) {
      query += `$${index + 1}${strings[index + 1] ?? ""}`;
    }
    const result = await db.query<T>(query, values);
    return result.rows;
  };
  return tag as unknown as Sql;
}

async function allPages(sql: Sql, userId: string, organizationId: string | null): Promise<TestTitle[]> {
  const result: TestTitle[] = [];
  let cursor: TitleCursor | null = null;
  for (let pageNumber = 0; pageNumber < 5; pageNumber += 1) {
    const rows = await listOwnedTitleRows<TestTitle>(sql, userId, userId.startsWith("studio-") ? "studio" : "independent_creator", organizationId, cursor);
    const hasMore = rows.length > TITLE_PAGE_SIZE;
    const page = rows.slice(0, TITLE_PAGE_SIZE);
    result.push(...page);
    if (!hasMore) return result;
    const last = page.at(-1);
    assert.ok(last?.created_at_cursor, "each page must return an exact-precision cursor timestamp");
    cursor = { createdAt: last.created_at_cursor, id: last.id };
    // Exercise the same opaque cursor serialization used by the server endpoint.
    cursor = JSON.parse(Buffer.from(encodeTitleCursor(cursor), "base64url").toString("utf8")) as TitleCursor;
  }
  throw new Error("Pagination did not terminate within the bounded test loop");
}

test("keyset pages preserve stable ordering and isolate two Creators and two Studio organisations", async (t) => {
  const db = new PGlite();
  t.after(async () => db.close());
  await db.exec(`
    create table bridge_titles (
      id text primary key,
      owner_user_id text not null,
      owner_account_type text not null,
      owner_organization_id uuid,
      merged_into_title_id text,
      created_at timestamptz not null,
      updated_at timestamptz not null
    );
    create table bridge_organization_memberships (
      id uuid primary key,
      organization_id uuid not null,
      user_id text not null,
      status text not null
    );
  `);

  const orgA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const orgB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  await db.query(
    "insert into bridge_organization_memberships (id, organization_id, user_id, status) values ($1,$2,$3,'active'),($4,$5,$6,'active')",
    [
      "11111111-1111-4111-8111-111111111111", orgA, "studio-a",
      "22222222-2222-4222-8222-222222222222", orgB, "studio-b",
    ],
  );

  const owners = [
    { userId: "creator-a", accountType: "independent_creator", orgId: null, prefix: "creator-a" },
    { userId: "creator-b", accountType: "independent_creator", orgId: null, prefix: "creator-b" },
    { userId: "studio-a", accountType: "studio", orgId: orgA, prefix: "studio-a" },
    { userId: "studio-b", accountType: "studio", orgId: orgB, prefix: "studio-b" },
    { userId: "studio-direct", accountType: "studio", orgId: null, prefix: "studio-direct" },
  ];
  const values: string[] = [];
  for (const owner of owners) {
    for (let index = 0; index < 205; index += 1) {
      const id = `${owner.prefix}-${String(index).padStart(4, "0")}`;
      values.push(
        `('${id}','${owner.userId}','${owner.accountType}',${owner.orgId ? `'${owner.orgId}'` : "null"},null,'2026-12-08T10:30:00.123456Z','2026-12-09T10:30:00.123456Z')`,
      );
    }
  }
  await db.exec(`
    insert into bridge_titles (id, owner_user_id, owner_account_type, owner_organization_id, merged_into_title_id, created_at, updated_at)
    values ${values.join(",")}
  `);

  const sql = makeSql(db);
  const creatorA = await allPages(sql, "creator-a", null);
  const creatorB = await allPages(sql, "creator-b", null);
  const studioA = await allPages(sql, "studio-a", orgA);
  const studioB = await allPages(sql, "studio-b", orgB);
  const studioDirect = await allPages(sql, "studio-direct", null);

  for (const [name, rows, prefix] of [
    ["Creator A", creatorA, "creator-a"],
    ["Creator B", creatorB, "creator-b"],
    ["Studio A", studioA, "studio-a"],
    ["Studio B", studioB, "studio-b"],
    ["Studio direct owner", studioDirect, "studio-direct"],
  ] as const) {
    assert.equal(rows.length, 205, `${name} should receive every owned title across pages`);
    assert.ok(rows.every((row) => row.id.startsWith(prefix)), `${name} must not receive another account's titles`);
    assert.equal(new Set(rows.map((row) => row.id)).size, 205, `${name} pages must not duplicate records`);
    assert.deepEqual(rows.map((row) => row.id), [...rows.map((row) => row.id)].sort().reverse(), `${name} ordering must be stable by created_at DESC, id DESC`);
  }
  assert.equal(creatorA.some((row) => row.id.startsWith("creator-b")), false);
  assert.equal(creatorB.some((row) => row.id.startsWith("creator-a")), false);
  assert.equal(studioA.some((row) => row.id.startsWith("studio-b")), false);
  assert.equal(studioB.some((row) => row.id.startsWith("studio-a")), false);
  assert.equal(studioDirect.some((row) => row.id.startsWith("studio-a")), false);

  await db.query("update bridge_organization_memberships set status='removed' where user_id=$1", ["studio-b"]);
  assert.equal((await allPages(sql, "studio-b", orgB)).length, 0, "a removed Studio membership must not retain organization title access");
});
