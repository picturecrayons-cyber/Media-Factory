import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { bridgeEnv } from "@/lib/bridge/env";
import { sendTransactionalEmail } from "@/lib/bridge/mail.server";
import { isValidHostingerBearer } from "@/lib/bridge/hostinger-incoming";
import { createRefundNotificationHandler } from "@/lib/bridge/refund-notification-handler";
export const Route=createFileRoute("/api/loop-refund-notification")({
 server:{handlers:{POST:async ({request})=>createRefundNotificationHandler({
  getSecret:bridgeEnv.loopRefundMailSecret,
  isAuthorized:isValidHostingerBearer,
  getSql,
  sendEmail:(message)=>sendTransactionalEmail({to:message.recipient_email,subject:message.subject,text:message.text_body,html:message.html_body??undefined,category:"loop_tvod_refund_notification"}),
  logError:(message)=>console.error("[loop-refund-notification]",message),
 })(request)}},
});
