export type RefundNotificationMessage = { id:string; recipient_email:string; subject:string; text_body:string; html_body:string|null; attempts:number };
export type RefundNotificationSql = <T extends Record<string, unknown> = Record<string, unknown>>(strings:TemplateStringsArray,...values:unknown[])=>Promise<T[]>;
export type RefundNotificationDependencies = {
 getSecret:()=>string|undefined;
 isAuthorized:(authorization:string,secret:string)=>boolean;
 getSql:()=>Promise<RefundNotificationSql>;
 sendEmail:(message:RefundNotificationMessage)=>Promise<unknown>;
 logError?:(message:string)=>void;
};
export function createRefundNotificationHandler(deps:RefundNotificationDependencies) {
 return async (request:Request):Promise<Response>=>{
  const secret=deps.getSecret(), authorization=request.headers.get("authorization")??"";
  if(!secret) return Response.json({error:"Refund mail dispatch is not configured"},{status:503});
  if(!deps.isAuthorized(authorization,secret)) return Response.json({error:"Unauthorized"},{status:401});
  let body:{eventKey?:unknown};
  try { body=await request.json(); } catch { return Response.json({error:"Invalid JSON"},{status:400}); }
  const eventKey=typeof body.eventKey==="string"?body.eventKey:"";
  if(!/^loop-refund:rfnd_[A-Za-z0-9]+(?::(?:requested|failed|partial))?$/.test(eventKey))
   return Response.json({error:"Invalid refund notification key"},{status:400});
  const sql=await deps.getSql();
  const claimed=await sql<RefundNotificationMessage>`
   update bridge_notification_outbox set status='sending',attempts=attempts+1,processing_started_at=now(),updated_at=now()
   where event_key=${eventKey} and next_attempt_at<=now() and status='pending'
   returning id,recipient_email,subject,text_body,html_body,attempts
  `;
  const message=claimed[0];
  if(!message){
   const existing=await sql<{status:string}>`select status from bridge_notification_outbox where event_key=${eventKey} limit 1`;
   if(existing[0]?.status==="sent") return Response.json({ok:true,duplicate:true});
   return Response.json({error:"Refund notification is not ready to send"},{status:409});
  }
  // SMTP has no idempotency key: ambiguous outcomes remain sending for manual reconciliation.
  try { await deps.sendEmail(message); }
  catch { deps.logError?.("SMTP outcome requires manual reconciliation"); return Response.json({error:"Refund notification outcome requires manual reconciliation"},{status:503}); }
  try {
   const done=await sql`update bridge_notification_outbox set status='sent',sent_at=now(),last_error=null,processing_started_at=null,updated_at=now() where id=${message.id}::uuid returning id`;
   if(!done[0]) throw new Error("Outbox sent-state update did not confirm a row");
  } catch { deps.logError?.("SMTP sent; outbox finalization requires manual reconciliation"); return Response.json({error:"Refund notification finalization requires manual reconciliation"},{status:503}); }
  return Response.json({ok:true,sent:true});
 };
}
