import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { bridgeEnv } from "./env";

/**
 * Read-only Super Admin inventory. Object keys, credentials and signed URLs
 * are intentionally never returned to the browser.
 */
export const getAdminStorageOverview = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Super Admin access required");

    const sql = await getSql();
    const [sessions, copies, objects, assets, publications, audit] = await Promise.all([
      sql<{ total: number; source_verified: number; ready_for_signoff: number; signed_off: number }>`
        select count(*)::int as total,
          count(*) filter (where status='SOURCE_VERIFIED')::int as source_verified,
          count(*) filter (where status='READY_FOR_SIGNOFF')::int as ready_for_signoff,
          count(*) filter (where status='SIGNED_OFF')::int as signed_off
        from bridge_dit_ingest_sessions
      `,
      sql<{ total: number; verified: number; primary_verified: number; recovery_verified: number }>`
        select count(*)::int as total,
          count(*) filter (where verified)::int as verified,
          count(*) filter (where verified and copy_type='PRIMARY')::int as primary_verified,
          count(*) filter (where verified and copy_type='RECOVERY')::int as recovery_verified
        from bridge_dit_copy_verifications
      `,
      sql<{ total: number; verified: number; pending: number; failed: number; primary_count: number; recovery_count: number }>`
        select count(*)::int as total,
          count(*) filter (where status='VERIFIED')::int as verified,
          count(*) filter (where status='UPLOAD_PENDING')::int as pending,
          count(*) filter (where status='FAILED')::int as failed,
          count(*) filter (where copy_type='PRIMARY')::int as primary_count,
          count(*) filter (where copy_type='RECOVERY')::int as recovery_count
        from bridge_dit_storage_objects
      `,
      sql<{ total: number; masters: number; artwork: number; trailers: number }>`
        select count(*)::int as total,
          count(*) filter (where kind='master')::int as masters,
          count(*) filter (where kind in ('poster','poster_vertical','poster_horizontal','thumbnail'))::int as artwork,
          count(*) filter (where kind='trailer')::int as trailers
        from bridge_assets
      `,
      sql<{ total: number; authorized: number; pending: number; revoked: number }>`
        select count(*)::int as total,
          count(*) filter (where authorization_status='authorized')::int as authorized,
          count(*) filter (where authorization_status='pending')::int as pending,
          count(*) filter (where authorization_status='revoked')::int as revoked
        from bridge_loop_publications
      `,
      sql<{ action: string; entity_type: string; entity_id: string | null; created_at: string | Date }>`
        select action, entity_type, entity_id, created_at
        from bridge_audit_logs
        where action ilike 'dit.%' or action ilike '%oci%' or action ilike '%loop%'
        order by created_at desc
        limit 12
      `,
    ]);

    return {
      storage: {
        provider: "Oracle Cloud Infrastructure",
        region: bridgeEnv.ociRegion() || null,
        primaryConfigured: Boolean(bridgeEnv.ociBucket()),
        recoveryConfigured: Boolean(bridgeEnv.ociRecoveryBucket()),
        separateBuckets: Boolean(bridgeEnv.ociBucket() && bridgeEnv.ociRecoveryBucket() && bridgeEnv.ociBucket() !== bridgeEnv.ociRecoveryBucket()),
        credentialsConfigured: Boolean(bridgeEnv.ociTenancyOcid() && bridgeEnv.ociUserOcid() && bridgeEnv.ociFingerprint() && bridgeEnv.ociPrivateKey() && bridgeEnv.ociRegion()),
      },
      sessions: sessions[0] ?? { total: 0, source_verified: 0, ready_for_signoff: 0, signed_off: 0 },
      copies: copies[0] ?? { total: 0, verified: 0, primary_verified: 0, recovery_verified: 0 },
      objects: objects[0] ?? { total: 0, verified: 0, pending: 0, failed: 0, primary_count: 0, recovery_count: 0 },
      assets: assets[0] ?? { total: 0, masters: 0, artwork: 0, trailers: 0 },
      publications: publications[0] ?? { total: 0, authorized: 0, pending: 0, revoked: 0 },
      audit: audit.map((row) => ({
        action: row.action,
        entityType: row.entity_type,
        entityId: row.entity_id,
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      })),
      mode: "READ_ONLY",
    };
  });
