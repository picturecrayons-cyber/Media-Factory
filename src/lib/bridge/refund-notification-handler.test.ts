import test from "node:test";
import assert from "node:assert/strict";
import {createRefundNotificationHandler,type RefundNotificationMessage,type RefundNotificationSql} from "./refund-notification-handler.ts";
const secret="test-only-secret", eventKey="loop-refund:rfnd_test123:requested";
const message:RefundNotificationMessage={id:"00000000-0000-4000-8000-000000000001",recipient_email:"test@example.invalid",subject:"Refund update",text_body:"Test",html_body:null,attempts:1};
function harness(o:{initialStatus?:"pending"|"sending"|"sent"|"failed";smtp?:()=>Promise<unknown>;failFinalize?:boolean;configured?:boolean}={}){
 let status=o.initialStatus??"pending",sends=0,claims=0;
 const sql=(async(strings:TemplateStringsArray,..._values:unknown[])=>{
  const q=strings.join(" ");
  if(q.includes("update bridge_notification_outbox")&&q.includes("status='sending'")){if(status!=="pending")return[];status="sending";claims++;return[{...message}];}
  if(q.includes("select status from bridge_notification_outbox"))return[{status}];
  if(q.includes("update bridge_notification_outbox")&&q.includes("status='sent'")){if(o.failFinalize)throw Error("db finalize failed");status="sent";return[{id:message.id}];}
  throw Error("Unexpected SQL: "+q);
 }) as RefundNotificationSql;
 const handler=createRefundNotificationHandler({getSecret:()=>o.configured===false?undefined:secret,isAuthorized:(a,s)=>a===`Bearer ${s}`,getSql:async()=>sql,sendEmail:async()=>{sends++;if(o.smtp)return o.smtp();return{ok:true};}});
 const request=(body:string,auth=`Bearer ${secret}`)=>new Request("https://unit.test/api/loop-refund-notification",{method:"POST",headers:{authorization:auth,"content-type":"application/json"},body});
 return{handler,request,get status(){return status},get sends(){return sends},get claims(){return claims}};
}
test("rejects missing configuration, bad bearer, malformed JSON and invalid event key",async()=>{
 const a=harness({configured:false});assert.equal((await a.handler(a.request(JSON.stringify({eventKey})))).status,503);
 const b=harness();assert.equal((await b.handler(b.request(JSON.stringify({eventKey}),"Bearer wrong"))).status,401);
 const c=harness();assert.equal((await c.handler(c.request("{"))).status,400);
 const d=harness();assert.equal((await d.handler(d.request(JSON.stringify({eventKey:"invalid"})))).status,400);assert.equal(d.sends,0);
});
test("claims pending row once and marks sent after SMTP success",async()=>{
 const h=harness(),r=await h.handler(h.request(JSON.stringify({eventKey})));assert.equal(r.status,200);assert.deepEqual(await r.json(),{ok:true,sent:true});assert.equal(h.claims,1);assert.equal(h.sends,1);assert.equal(h.status,"sent");
});
test("concurrent duplicate requests cannot both claim or send",async()=>{
 const h=harness(),[a,b]=await Promise.all([h.handler(h.request(JSON.stringify({eventKey}))),h.handler(h.request(JSON.stringify({eventKey})))]);
 assert.deepEqual([a.status,b.status],[200,409]);assert.equal(h.claims,1);assert.equal(h.sends,1);
});
test("sent event is acknowledged as duplicate without another email",async()=>{
 const h=harness({initialStatus:"sent"}),r=await h.handler(h.request(JSON.stringify({eventKey})));assert.equal(r.status,200);assert.deepEqual(await r.json(),{ok:true,duplicate:true});assert.equal(h.sends,0);
});
test("SMTP failure leaves sending claim and prevents automatic retry",async()=>{
 const h=harness({smtp:async()=>{throw Error("SMTP unavailable")}}),a=await h.handler(h.request(JSON.stringify({eventKey}))),b=await h.handler(h.request(JSON.stringify({eventKey})));
 assert.equal(a.status,503);assert.equal(b.status,409);assert.equal(h.status,"sending");assert.equal(h.sends,1);assert.equal(h.claims,1);
});
test("post-SMTP finalization failure cannot trigger duplicate send",async()=>{
 const h=harness({failFinalize:true}),a=await h.handler(h.request(JSON.stringify({eventKey}))),b=await h.handler(h.request(JSON.stringify({eventKey})));
 assert.equal(a.status,503);assert.equal(b.status,409);assert.equal(h.status,"sending");assert.equal(h.sends,1);assert.equal(h.claims,1);
});
test("sending and failed rows are not auto-claimed",async()=>{
 for(const initialStatus of ["sending","failed"] as const){const h=harness({initialStatus}),r=await h.handler(h.request(JSON.stringify({eventKey})));assert.equal(r.status,409);assert.equal(h.sends,0);assert.equal(h.claims,0);}
});
