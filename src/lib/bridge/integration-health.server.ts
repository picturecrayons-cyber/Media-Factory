import { createServerFn } from "@tanstack/react-start";
import { Buffer } from "node:buffer";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertAal2BearerToken } from "@/lib/auth/assurance";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { bridgeEnv, integrationStatus } from "./env";
import { verifyBucketAccess } from "./oci-object-storage.server";

type CheckStatus = "HEALTHY" | "FAILED" | "MISSING" | "CONFIGURED_ONLY";
type Check = { key: string; status: CheckStatus; detail: string; durationMs: number | null };

async function runCheck(key: string, configured: boolean, action: () => Promise<void>): Promise<Check> {
  if (!configured) return { key, status: "MISSING", detail: "Required configuration is missing", durationMs: null };
  const started = Date.now();
  try {
    await action();
    return { key, status: "HEALTHY", detail: "Read-only connection succeeded", durationMs: Date.now() - started };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const detail = /^HTTP_\d{3}$/.test(message) ? message : /timeout|timed out/i.test(message) ? "TIMEOUT" : "CONNECTION_FAILED";
    return { key, status: "FAILED", detail, durationMs: Date.now() - started };
  }
}

export const checkBridgeIntegrationHealth = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Super Admin access required");
    assertAal2BearerToken(context.bearerToken ?? undefined);
    const configured = integrationStatus();

    const checks = await Promise.all([
      runCheck("postgres", configured.postgres, async () => {
        const sql = await getSql();
        const rows = await sql<{ ok: number }>`select 1 as ok`;
        if (rows[0]?.ok !== 1) throw new Error("CONNECTION_FAILED");
      }),
      runCheck("supabase", configured.supabase, async () => {
        const url = bridgeEnv.supabaseUrl();
        const key = bridgeEnv.supabaseAnon();
        if (!url || !key) throw new Error("CONFIG_MISSING");
        const response = await fetch(new URL("/auth/v1/health", url), {
          method: "GET",
          headers: { apikey: key },
          signal: AbortSignal.timeout(8_000),
        });
        if (!response.ok) throw new Error(`HTTP_${response.status}`);
        await response.body?.cancel();
      }),
      runCheck("razorpay", configured.razorpay, async () => {
        const key = bridgeEnv.razorpayKeyId();
        const secret = bridgeEnv.razorpayKeySecret();
        if (!key || !secret) throw new Error("CONFIG_MISSING");
        const response = await fetch("https://api.razorpay.com/v1/payments?count=1", {
          method: "GET",
          headers: { Authorization: `Basic ${Buffer.from(`${key}:${secret}`).toString("base64")}` },
          signal: AbortSignal.timeout(8_000),
        });
        if (!response.ok) throw new Error(`HTTP_${response.status}`);
        await response.body?.cancel();
      }),
      runCheck("oci", configured.oci, async () => {
        await verifyBucketAccess();
      }),
      runCheck("ociRecovery", configured.ociRecovery, async () => {
        const bucket = bridgeEnv.ociRecoveryBucket();
        if (!bucket) throw new Error("CONFIG_MISSING");
        await verifyBucketAccess(bucket);
      }),
      runCheck("mail", configured.mail, async () => {
        const host = bridgeEnv.smtpHost();
        const user = bridgeEnv.smtpUser();
        const pass = bridgeEnv.smtpPass();
        if (!host || !user || !pass) throw new Error("CONFIG_MISSING");
        const port = Number(bridgeEnv.smtpPort());
        const nodemailer = await import("nodemailer");
        const transporter = nodemailer.createTransport({
          host, port, secure: port === 465, auth: { user, pass },
          connectionTimeout: 8_000, greetingTimeout: 8_000, socketTimeout: 8_000,
        });
        try {
          const valid = await transporter.verify();
          if (!valid) throw new Error("CONNECTION_FAILED");
        } finally {
          transporter.close();
        }
      }),
    ]);

    checks.push(
      {
        key: "razorpayWebhook",
        status: configured.razorpayWebhook ? "CONFIGURED_ONLY" : "MISSING",
        detail: "Inbound webhook secret presence only; no webhook or payment event was generated",
        durationMs: null,
      },
      {
        key: "hostingerIncomingWebhook",
        status: configured.hostingerIncomingWebhook ? "CONFIGURED_ONLY" : "MISSING",
        detail: "Inbound webhook secret presence only; no test message was sent",
        durationMs: null,
      },
    );

    return { checkedAt: new Date().toISOString(), checks };
  });
