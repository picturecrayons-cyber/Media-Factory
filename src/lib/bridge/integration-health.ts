import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { assertAal2BearerToken } from "@/lib/auth/assurance";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { bridgeEnv, integrationStatus } from "./env";

type Check = {
  key: string;
  status: "HEALTHY" | "CONFIGURED_ONLY" | "MISSING" | "FAILED";
  detail: string;
  durationMs?: number;
};

export const checkBridgeIntegrationHealth = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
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
      checks.push({ key: "supabase", status: "MISSING", detail: "Supabase URL and API configuration are not present." });
    } else if (!bridgeEnv.supabaseAnon()) {
      checks.push({ key: "supabase", status: "CONFIGURED_ONLY", detail: "Supabase URL is configured, but no public API key is available for a safe health probe; the service-role key is not used." });
    } else {
      const began = Date.now();
      try {
        const response = await fetch(`${bridgeEnv.supabaseUrl()}/auth/v1/health`, {
          method: "GET",
          headers: { apikey: bridgeEnv.supabaseAnon()! },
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
      ["razorpay", "Razorpay credentials are present; no payment API was called and no customer payment was accessed."],
      ["razorpayWebhook", "Webhook secret is present; no webhook was replayed."],
      ["oci", "OCI credentials are present; no bucket listing, object read or upload was performed."],
      ["ociRecovery", "Recovery bucket configuration is present; no recovery object was accessed."],
      ["mail", "SMTP credentials are present; no SMTP connection or email was sent."],
      ["hostingerIncomingWebhook", "Incoming webhook secret is present; no webhook was invoked."],
      ["founderSuperAdminIdentity", "Exact founder user-ID binding is configured; identifier value is not exposed."],
      ["existingSuperAdminIdentity", "Exact existing Super Admin user-ID binding is configured; identifier value is not exposed."],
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
