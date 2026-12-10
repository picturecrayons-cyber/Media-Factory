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
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 5000));
    await Promise.race([sql`select 1 as healthy`, timeout]);
    databaseOk = true;
    checks.push({ key: "database", status: "PASS", summary: "Database connection and bounded SELECT check passed.", evidence: { query: "SELECT 1", timeoutMs: 5000 } });
  } catch {
    checks.push({ key: "database", status: "FAIL", summary: "Database connection check failed or timed out.", evidence: { timeoutMs: 5000 } });
  }

  const config = integrationStatus();
  const configItems: Array<[string, boolean]> = [
    ["supabase", config.supabase],
    ["razorpay", config.razorpay],
    ["razorpay_webhook", config.razorpayWebhook],
    ["oci_primary", config.oci],
    ["oci_recovery", config.ociRecovery],
    ["mail", config.mail],
    ["hostinger_incoming", config.hostingerIncomingWebhook],
  ];
  for (const [key, configured] of configItems) {
    checks.push({
      key,
      status: "NOT_VERIFIED",
      summary: configured ? "Configuration is present; functional integration test is not yet certified." : "Required configuration is absent; integration is not verified.",
      evidence: { configured },
    });
  }

  const status = !databaseOk ? "FAIL" : "NOT_VERIFIED";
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
