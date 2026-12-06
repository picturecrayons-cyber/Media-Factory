import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { assertAal2BearerToken } from "@/lib/auth/assurance";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { bridgeEnv, integrationStatus } from "./env";
import { Buffer } from "node:buffer";
import { verifyBucketAccess } from "./oci-object-storage.server";

type Check = {
  key: string;
  status: "HEALTHY" | "CONFIGURED_ONLY" | "MISSING" | "FAILED";
  detail: string;
  durationMs?: number;
};

export const checkBridgeIntegrationHealth = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({}).optional())
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Super Admin access required");
    await assertAal2BearerToken(context.bearerToken);

    const configured = integrationStatus();
    const checks: Check[] = [];
    const started = Date.now();

    if (!configured.postgres) {
      checks.push({ key: "postgres", status: "MISSING", detail: "Database connection string is not configured." });
    } else {
      const began = Date.now();
      try {
        const sql = await getSql();
        await sql`select 1 as health_check`;
        checks.push({ key: "postgres", status: "HEALTHY", detail: "Read-only PostgreSQL query succeeded.", durationMs: Date.now() - began });
      } catch {
        checks.push({ key: "postgres", status: "FAILED", detail: "Read-only PostgreSQL query failed; details suppressed.", durationMs: Date.now() - began });
      }
    }

    if (!configured.supabase) {
      checks.push({ key: "supabase", status: "MISSING", detail: "Supabase URL and publishable/API key are not both configured." });
    } else {
      const began = Date.now();
      try {
        const base = bridgeEnv.supabaseUrl();
        const key = bridgeEnv.supabaseAnon() || bridgeEnv.supabaseService();
        const response = await fetch(`${base}/auth/v1/health`, {
          method: "GET",
          headers: { apikey: key ?? "" },
          signal: AbortSignal.timeout(5000),
        });
        checks.push({
          key: "supabase",
          status: response.ok ? "HEALTHY" : "FAILED",
          detail: response.ok ? "Supabase Auth health endpoint responded successfully." : "Supabase Auth health endpoint returned a non-success status; body suppressed.",
          durationMs: Date.now() - began,
        });
      } catch {
        checks.push({ key: "supabase", status: "FAILED", detail: "Supabase Auth health request failed; details suppressed.", durationMs: Date.now() - began });
      }
    }

    if (!configured.razorpay) {
      checks.push({ key: "razorpay", status: "MISSING", detail: "Razorpay API credentials are not configured." });
    } else {
      const began = Date.now();
      try {
        const keyId = bridgeEnv.razorpayKeyId();
        const secret = bridgeEnv.razorpayKeySecret();
        if (!keyId || !secret) throw new Error("CONFIG_MISSING");
        const response = await fetch("https://api.razorpay.com/v1/payments?count=1", {
          method: "GET",
          headers: { Authorization: `Basic ${Buffer.from(`${keyId}:${secret}`).toString("base64")}` },
          signal: AbortSignal.timeout(8_000),
        });
        await response.body?.cancel();
        checks.push({ key: "razorpay", status: response.ok ? "HEALTHY" : "FAILED", detail: response.ok ? "Read-only Razorpay API request succeeded; response data discarded." : "Razorpay API returned a non-success status; response data discarded.", durationMs: Date.now() - began });
      } catch {
        checks.push({ key: "razorpay", status: "FAILED", detail: "Read-only Razorpay API check failed; details suppressed.", durationMs: Date.now() - began });
      }
    }

    if (!configured.oci) {
      checks.push({ key: "oci", status: "MISSING", detail: "Oracle OCI storage credentials are not configured." });
    } else {
      const began = Date.now();
      try {
        await verifyBucketAccess();
        checks.push({ key: "oci", status: "HEALTHY", detail: "OCI bucket metadata request succeeded; no object was listed or read.", durationMs: Date.now() - began });
      } catch {
        checks.push({ key: "oci", status: "FAILED", detail: "OCI bucket metadata check failed; details suppressed.", durationMs: Date.now() - began });
      }
    }

    if (!configured.ociRecovery) {
      checks.push({ key: "ociRecovery", status: "MISSING", detail: "A distinct recovery bucket is not configured." });
    } else {
      const began = Date.now();
      try {
        const bucket = bridgeEnv.ociRecoveryBucket();
        if (!bucket) throw new Error("CONFIG_MISSING");
        await verifyBucketAccess(bucket);
        checks.push({ key: "ociRecovery", status: "HEALTHY", detail: "Recovery bucket metadata request succeeded; no recovery object was listed or read.", durationMs: Date.now() - began });
      } catch {
        checks.push({ key: "ociRecovery", status: "FAILED", detail: "OCI recovery bucket metadata check failed; details suppressed.", durationMs: Date.now() - began });
      }
    }

    if (!configured.mail) {
      checks.push({ key: "mail", status: "MISSING", detail: "SMTP connection credentials are not configured." });
    } else {
      const began = Date.now();
      let transporter: import("nodemailer").Transporter | undefined;
      try {
        const host = bridgeEnv.smtpHost();
        const user = bridgeEnv.smtpUser();
        const pass = bridgeEnv.smtpPass();
        const port = Number(bridgeEnv.smtpPort());
        if (!host || !user || !pass) throw new Error("CONFIG_MISSING");
        const nodemailer = await import("nodemailer");
        transporter = nodemailer.createTransport({
          host, port, secure: port === 465, auth: { user, pass },
          connectionTimeout: 8_000, greetingTimeout: 8_000, socketTimeout: 8_000,
        });
        const valid = await transporter.verify();
        checks.push({ key: "mail", status: valid ? "HEALTHY" : "FAILED", detail: valid ? "SMTP authentication succeeded; no email was sent." : "SMTP verification failed; no email was sent.", durationMs: Date.now() - began });
      } catch {
        checks.push({ key: "mail", status: "FAILED", detail: "SMTP connection verification failed; no email was sent.", durationMs: Date.now() - began });
      } finally {
        transporter?.close();
      }
    }

    const configOnly: Array<[keyof typeof configured, string]> = [
      ["razorpayWebhook", "Webhook secret is present; no webhook was replayed."],
      ["hostingerIncomingWebhook", "Incoming webhook secret is present; no webhook was invoked."],
    ];
    for (const [key, detail] of configOnly) {
      checks.push({
        key,
        status: configured[key] ? "CONFIGURED_ONLY" : "MISSING",
        detail: configured[key] ? detail : "Required configuration is missing.",
      });
    }

    return { checks, checkedAt: new Date().toISOString(), durationMs: Date.now() - started, readOnly: true };
  });
