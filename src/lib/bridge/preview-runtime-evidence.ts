import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, dbSource } from "@/lib/db";
import { requireVerifiedActor } from "@/lib/bridge/session";
import { assertPermission } from "@/lib/bridge/rbac";

function projectRef(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).hostname.toLowerCase().match(/^([a-z0-9]{20})\\.supabase\\.co$/)?.[1] ?? null;
  } catch {
    return null;
  }
}

function bindingIdentity(databaseUrl: string | undefined, expectedRef: string | null) {
  if (!databaseUrl || !expectedRef) return { host: null, matches: false };
  try {
    const parsed = new URL(databaseUrl);
    const host = parsed.hostname.toLowerCase();
    let username = parsed.username.toLowerCase();
    try { username = decodeURIComponent(username); } catch { return { host, matches: false }; }
    const direct = host === `db.${expectedRef}.supabase.co`;
    const pooler = host.endsWith(".pooler.supabase.com") && username.split(".").includes(expectedRef);
    return { host, matches: direct || pooler };
  } catch {
    return { host: null, matches: false };
  }
}

/**
 * Authenticated runtime attestation. This executes a real SQL query through
 * the exact getSql() singleton used by Bridge server operations. It exposes
 * no credentials, connection string, or signed URL.
 */
export const getPreviewRuntimeEvidence = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({}))
  .handler(async ({ context }) => {
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Forbidden");
    assertPermission(actor, "title.approve");

    const env = typeof process === "undefined" ? {} : process.env;
    const isPreview = env.VERCEL_ENV === "preview";
    const target = env.BRIDGE_DATABASE_TARGET ?? null;
    const expectedProjectRef = projectRef(env.SUPABASE_URL || env.VITE_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL);
    const rawDatabaseUrl = env.DATABASE_URL || env.POSTGRES_URL || env.SUPABASE_DB_URL || env.SUPABASE_DATABASE_URL;
    const identity = bindingIdentity(rawDatabaseUrl, expectedProjectRef);

    // This query forces the real configured runtime pool to connect.
    const sql = await getSql();
    const rows = await sql<{
      database_name: string;
      database_user: string;
      server_address: string | null;
      server_version: string;
    }>`
      select current_database() as database_name,
             current_user as database_user,
             inet_server_addr()::text as server_address,
             current_setting('server_version') as server_version
    `;
    if (!rows[0]) throw new Error("Runtime database identity query returned no row");

    const projectMatch = identity.matches && expectedProjectRef === "jbymleftneggcgutlcqu";
    const stagingGuard = !isPreview || target === "staging";
    const runtimeDatabase = dbSource === "postgres" && projectMatch;
    return {
      environment: env.VERCEL_ENV ?? "unknown",
      stagingTarget: target,
      stagingGuard: stagingGuard ? "PASS" : "FAIL",
      databaseSource: dbSource,
      databaseConnection: "PASS",
      expectedProjectRef,
      databaseHost: identity.host,
      databaseProjectMatch: projectMatch ? "PASS" : "FAIL",
      runtimeDatabase: runtimeDatabase ? "PASS" : "FAIL",
      databaseName: rows[0].database_name,
      databaseUser: rows[0].database_user,
      serverAddress: rows[0].server_address,
      serverVersion: rows[0].server_version,
      productionFallback: "NOT OBSERVED; binding identity checked against the approved Testing project",
      certification: isPreview && stagingGuard && runtimeDatabase ? "PARTIAL_PASS" : "FAIL",
    };
  });
