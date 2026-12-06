import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { assertAal2BearerToken } from "@/lib/auth/assurance";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { bridgeEnv, integrationStatus } from "./env";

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

    const configOnly: Array<[keyof typeof configured, string]> = [
      ["razorpay", "Credentials are present; no payment API or customer payment was accessed."],
      ["razorpayWebhook", "Webhook secret is present; no webhook was replayed."],
      ["oci", "OCI credentials are present; no bucket listing, object read or upload was performed."],
      ["ociRecovery", "Primary and recovery bucket configuration is present; no recovery object was accessed."],
      ["mail", "SMTP credentials are present; no SMTP connection or email was sent."],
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
