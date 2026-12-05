import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const sqlPath = fileURLToPath(
  new URL("../supabase/tests/public-loop-catalog-security.sql", import.meta.url),
);
const sql = readFileSync(sqlPath, "utf8");

test("public Loop catalog security regression is read-only and checks the RPC boundary", () => {
  assert.match(sql, /^-- Read-only security regression/m);
  assert.match(sql, /pg_get_functiondef/);
  assert.match(sql, /SECURITY DEFINER/);
  assert.match(sql, /search_path/);
  assert.match(sql, /has_function_privilege\('anon'/);
  assert.match(sql, /grantee = 0 AND a\.privilege_type = 'EXECUTE'/);
  assert.match(sql, /authorization_status = ''AUTHORIZED''/);
  assert.match(sql, /approved_at is not null/);
  assert.match(sql, /revoked_at is null/);
  assert.match(sql, /territories @> array\[''WORLDWIDE''\]/);
  assert.match(sql, /languages @> array\[l\.language\]/);
  assert.match(sql, /exploitation_models @> array\[l\.access_tier\]/);
  assert.match(sql, /rg\.status = ''VALID''/);
  assert.match(sql, /lc\.status = ''APPROVED''/);
  assert.match(sql, /q\.status = ''PASSED''/);
  assert.match(sql, /delivery_status = ''READY''/);
  assert.match(sql, /bridge_rights_grants/);
  assert.match(sql, /bridge_legal_cases/);
  assert.match(sql, /bridge_qc_cases/);
  assert.doesNotMatch(sql, /\b(insert into|update public\.|delete from|alter table|create table|drop table)\b/i);
});
