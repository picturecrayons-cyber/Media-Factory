import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source=readFileSync(new URL("./investor-overview.ts",import.meta.url),"utf8");
test("Super Admin investor overview is server-gated and aggregate-only",()=>{
 assert.match(source,/actor\.internalRole !== "super_admin"/);
 assert.match(source,/from bridge_title_investors/);
 assert.match(source,/from bridge_payments/);
 assert.match(source,/verified_at is not null/);
 assert.match(source,/from bridge_buyer_prospects/);
 assert.doesNotMatch(source,/investor_name|investor_user_id|notes/);
});
