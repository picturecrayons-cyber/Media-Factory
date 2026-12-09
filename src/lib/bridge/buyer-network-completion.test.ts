import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("buyer content mapping is separate from buyer title access, deals and publication", async()=>{
 const source=await readFile(new URL("./buyer-network-completion.ts",import.meta.url),"utf8");
 assert.match(source,/canAccessAdminWorkstations/);
 assert.match(source,/account_type='buyer'/);
 assert.match(source,/RESEARCH_MATCH/);
 assert.match(source,/INTRODUCTION_APPROVED/);
 assert.match(source,/Story \/ Concept must pass its independent curation workflow/);
 assert.match(source,/Finished Film must clear existing QC and rights workflows/);
 assert.match(source,/Use the authorized existing Bridge deal workflow/);
 assert.doesNotMatch(source,/insert into bridge_buyer_title_access/i);
 assert.doesNotMatch(source,/insert into bridge_entitlements/i);
 assert.doesNotMatch(source,/insert into bridge_loop_publications/i);
 assert.doesNotMatch(source,/sendTransactionalEmail|bridge_notification_outbox/);
 assert.match(source,/listBuyerContentTargets/);
 assert.match(source,/record_classification===\"TEST\"/);
 assert.match(source,/Internal test, archived or merged title records cannot be mapped/);
 assert.match(source,/Internal test, archived or merged concept records cannot be mapped/);
 const consoleSource=await readFile(new URL("../../components/bridge/buyer-network-console.tsx",import.meta.url),"utf8");
 assert.match(consoleSource,/listBuyerContentTargets/);
 assert.match(consoleSource,/Select canonical Bridge title/);
 assert.match(consoleSource,/Select canonical Story \/ Concept/);
 assert.match(consoleSource,/mappingStates\[m\.id\]/);

});
