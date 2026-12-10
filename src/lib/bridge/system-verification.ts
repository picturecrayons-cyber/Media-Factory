import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getSql } from "@/lib/db";
import { authMiddleware } from "@/lib/auth/middleware";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { canAccessDashboard } from "./rbac";
import { bridgeEnv, integrationStatus } from "./env";

type VerificationCheck = {
  key: string;
  status: "PASS" | "FAIL" | "NOT_VERIFIED";
  summary: string;
  evidence: Record<string, string | number | boolean | null>;
};

export async function executeSystemVerification(source: "SCHEDULED" | "MANUAL" = "SCHEDULED") {
  const checkedAt = new Date();
  const checks: VerificationCheck[] = [];
  let databaseOk = false;
  try {
    const sql = await getSql();
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 4000));
    await Promise.race([sql`select 1 as healthy`, timeout]);
    databaseOk = true;
    checks.push({ key: "database", status: "PASS", summary: "Database connection and bounded SELECT check passed.", evidence: { query: "SELECT 1", timeoutMs: 4000 } });
  } catch {
    checks.push({ key: "database", status: "FAIL", summary: "Database connection check failed or timed out.", evidence: { timeoutMs: 5000 } });
  }

  const config = integrationStatus();
  // External probes are read-only and run concurrently; configured secrets are never persisted as evidence.
  const recordCheck = (key: string, status: VerificationCheck["status"], summary: string, evidence: VerificationCheck["evidence"] = {}) => {
    checks.push({ key, status, summary, evidence });
  };
  const boundedFetch = async (url: string, init: RequestInit = {}) => fetch(url, { ...init, signal: AbortSignal.timeout(4000) });

  await Promise.all([
    (async () => {
      if (!config.supabase) return recordCheck("supabase", "NOT_VERIFIED", "Supabase endpoint or API key is not configured.", { configured: false });
      try {
        const url = bridgeEnv.supabaseUrl()!;
        const key = bridgeEnv.supabaseService() || bridgeEnv.supabaseAnon()!;
        const response = await boundedFetch(new URL("/rest/v1/", url).toString(), {
          headers: { apikey: key, Authorization: "Bearer " + key, Accept: "application/openapi+json" },
        });
        const httpStatus = response.status;
        await response.body?.cancel();
        recordCheck("supabase", response.ok ? "PASS" : "FAIL", response.ok ? "Supabase REST endpoint responded successfully." : "Supabase REST health request was rejected.", { httpStatus });
      } catch {
        recordCheck("supabase", "FAIL", "Supabase REST health request failed or timed out.", { timeoutMs: 4000 });
      }
    })(),
    (async () => {
      if (!config.razorpay) return recordCheck("razorpay", "NOT_VERIFIED", "Razorpay read-only credentials are not configured.", { configured: false });
      try {
        const key = bridgeEnv.razorpayKeyId()!;
        const secret = bridgeEnv.razorpayKeySecret()!;
        const response = await boundedFetch("https://api.razorpay.com/v1/payments?count=1", {
          headers: { Authorization: "Basic " + Buffer.from(key + ":" + secret).toString("base64") },
        });
        const httpStatus = response.status;
        await response.body?.cancel();
        recordCheck("razorpay", response.ok ? "PASS" : "FAIL", response.ok ? "Razorpay read-only payments endpoint responded successfully." : "Razorpay read-only health request was rejected.", { httpStatus });
      } catch {
        recordCheck("razorpay", "FAIL", "Razorpay read-only health request failed or timed out.", { timeoutMs: 4000 });
      }
    })(),
    (async () => {
      if (!config.oci) return recordCheck("oci_primary", "NOT_VERIFIED", "Primary OCI Object Storage configuration is incomplete.", { configured: false });
      try {
        const { verifyOciBucketAccess } = await import("./oci-object-storage.server");
        await verifyOciBucketAccess();
        recordCheck("oci_primary", "PASS", "OCI Primary bucket HEAD request succeeded.", { bucketConfigured: true, readOnly: true });
      } catch {
        recordCheck("oci_primary", "FAIL", "OCI Primary bucket health check failed or timed out.", { timeoutMs: 4000, readOnly: true });
      }
    })(),
    (async () => {
      if (!config.ociRecovery) return recordCheck("oci_recovery", "NOT_VERIFIED", "A distinct OCI Recovery bucket is not configured.", { configured: false });
      try {
        const { verifyOciBucketAccess } = await import("./oci-object-storage.server");
        await verifyOciBucketAccess(bridgeEnv.ociRecoveryBucket());
        recordCheck("oci_recovery", "PASS", "OCI Recovery bucket HEAD request succeeded.", { distinctBucketConfigured: true, readOnly: true });
      } catch {
        recordCheck("oci_recovery", "FAIL", "OCI Recovery bucket health check failed or timed out.", { timeoutMs: 4000, readOnly: true });
      }
    })(),
  ]);

  recordCheck("razorpay_webhook", "NOT_VERIFIED", config.razorpayWebhook ? "Webhook secret is configured; signature delivery is not functionally tested by this read-only check." : "Webhook secret is not configured.", { configured: config.razorpayWebhook });
  recordCheck("mail", "NOT_VERIFIED", config.mail ? "SMTP credentials are configured; no test email was sent." : "SMTP configuration is incomplete.", { configured: config.mail, noEmailSent: true });
  recordCheck("hostinger_incoming", "NOT_VERIFIED", config.hostingerIncomingWebhook ? "Incoming-mail webhook secret is configured; provider delivery is not functionally tested." : "Incoming-mail webhook secret is not configured.", { configured: config.hostingerIncomingWebhook });
  recordCheck("cron_secret", "NOT_VERIFIED", bridgeEnv.cronSecret() ? "Cron authentication secret is configured; scheduled invocation has not yet been confirmed." : "CRON_SECRET is missing; scheduled checks will fail closed.", { configured: Boolean(bridgeEnv.cronSecret()) });

  const status = checks.some((check) => check.status === "FAIL") ? "FAIL" : checks.every((check) => check.status === "PASS") ? "PASS" : "NOT_VERIFIED";
  const sql = await getSql();
  const [row] = await sql<{ id: string; checked_at: string; next_check_at: string }>`
    insert into bridge_system_verification_runs(source,status,checked_at,next_check_at,checks,error_summary)
    values (${source},${status},${checkedAt.toISOString()},${new Date(checkedAt.getTime() + 30 * 60 * 1000).toISOString()},
      ${JSON.stringify(checks)}::jsonb,
      ${databaseOk ? null : "Database health check failed."})
    returning id::text, checked_at::text, next_check_at::text
  `;
  return { id: row.id, status, checkedAt: row.checked_at, nextCheckAt: row.next_check_at, checks };
}

export const listSystemVerificationRuns = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ limit: z.number().int().min(1).max(50).default(10) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!canAccessDashboard(actor)) throw new Error("Super Admin access required");
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      source: string;
      status: "PASS" | "FAIL" | "NOT_VERIFIED";
      checked_at: string;
      next_check_at: string;
      checks: VerificationCheck[];
      error_summary: string | null;
    }>`
      select id::text,source,status,checked_at::text,next_check_at::text,checks,error_summary
      from bridge_system_verification_runs
      order by checked_at desc limit ${data.limit}
    `;
    const now = Date.now();
    return {
      runs: rows.map((row) => ({
        id: row.id,
        source: row.source,
        status: row.status === "PASS" && now - Date.parse(row.checked_at) > 60 * 60 * 1000 ? "NOT_VERIFIED" : row.status,
        checkedAt: row.checked_at,
        nextCheckAt: row.next_check_at,
        checks: row.checks,
        errorSummary: row.error_summary,
        stale: now - Date.parse(row.checked_at) > 60 * 60 * 1000,
      })),
    };
  });

export const runManualSystemVerification = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({}))
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!canAccessDashboard(actor)) throw new Error("Super Admin access required");
    return executeSystemVerification("MANUAL");
  });
