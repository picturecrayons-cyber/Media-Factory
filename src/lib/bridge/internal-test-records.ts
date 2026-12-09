import { createServerFn } from "@tanstack/react-start";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { assertPermission } from "@/lib/bridge/rbac";
import { requireVerifiedActor } from "@/lib/bridge/session";
import { assertNotDevUser } from "@/lib/bridge/guards";
import { writeAudit } from "@/lib/bridge/audit";

async function requireTestRecordsAdmin(userId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (actor.internalRole !== "admin" && actor.internalRole !== "super_admin") {
    throw new Error("Forbidden");
  }
  assertPermission(actor, "title.internal_test.manage");
  return actor;
}

const dependencyQueries = [
  ["assets", "bridge_assets", "title_id"],
  ["assetVersions", "bridge_asset_versions", "title_id"],
  ["productionAssets", "bridge_production_assets", "title_id"],
  ["productionLinks", "bridge_production_title_links", "title_id"],
  ["rightsGrants", "bridge_rights_grants", "title_id"],
  ["legalCases", "bridge_legal_cases", "title_id"],
  ["legalEvidenceReviews", "bridge_legal_evidence_reviews", "title_id"],
  ["qcCases", "bridge_qc_cases", "title_id"],
  ["payments", "bridge_payments", "title_id"],
  ["deliveries", "bridge_delivery_jobs", "title_id"],
  ["entitlements", "bridge_entitlements", "title_id"],
  ["loopPublications", "bridge_loop_publications", "bridge_title_id"],
  ["licenses", "bridge_title_licenses", "title_id"],
  ["documentLinks", "bridge_title_document_links", "title_id"],
  ["buyerAccess", "bridge_buyer_title_access", "title_id"],
  ["settlements", "bridge_title_settlements", "title_id"],
  ["investors", "bridge_title_investors", "title_id"],
  ["ownerSubmissions", "bridge_title_owner_submissions", "title_id"],
  ["submissionIntake", "bridge_title_submission_intake", "title_id"],
  ["licenseDestinations", "bridge_title_license_destinations", "title_id"],
  ["clearance", "bridge_clearance", "title_id"],
  ["deals", "bridge_deals", "title_id"],
  ["deskNotes", "bridge_desk_notes", "title_id"],
  ["deskOffers", "bridge_desk_offers", "title_id"],
  ["destinationPackages", "bridge_destination_packages", "title_id"],
  ["ditSessions", "bridge_dit_ingest_sessions", "title_id"],
  ["financialLedger", "bridge_financial_ledger", "title_id"],
  ["languageRights", "bridge_language_rights", "title_id"],
  ["licensePackages", "bridge_license_packages", "title_id"],
  ["outletDeals", "bridge_outlet_deals", "title_id"],
  ["ownerSubmissionEvents", "bridge_owner_submission_events", "title_id"],
  ["packageEntitlements", "bridge_package_entitlements", "title_id"],
  ["productionScheduleEvents", "bridge_production_schedule_events", "title_id"],
  ["screenerRequests", "bridge_screener_requests", "title_id"],
  ["serviceOrders", "bridge_service_orders", "title_id"],
  ["serviceQuotes", "bridge_service_quotes", "title_id"],
  ["serviceSettlementRules", "bridge_service_settlement_rules", "title_id"],
  ["storyConceptSubmissions", "bridge_story_concept_submissions", "title_id"],
  ["gateCertifications", "bridge_title_gate_certifications", "title_id"],
  ["seo", "bridge_title_seo", "title_id"],
  ["loopMigration", "loop_media_migration_queue", "title_id"],
  ["loopTitles", "loop_titles", "bridge_title_id"],
  ["legacyLinks", "streamvista_legacy_links", "bridge_title_id"],
  ["streamvistaOrders", "streamvista_orders", "bridge_title_id"],
] as const;

async function readDependencies(sql: Sql, titleId: string) {
  const counts = await Promise.all(dependencyQueries.map(async ([key, table, column]) => {
    const rows = await sql.query<{ count: number }>(
      `select count(*)::int as count from public.${table} where ${column} = $1`,
      [titleId],
    );
    return [key, Number(rows[0]?.count ?? 0)] as const;
  }));
  const [aliases, mergeAudits, mergePointers, creatorNotifications, loopReferences] = await Promise.all([
    sql.query<{ count: number }>(
      "select count(*)::int as count from public.bridge_title_merge_aliases where retiring_title_id=$1 or canonical_title_id=$1",
      [titleId],
    ),
    sql.query<{ count: number }>(
      "select count(*)::int as count from public.bridge_title_merge_audits where retiring_title_id=$1 or canonical_title_id=$1",
      [titleId],
    ),
    sql.query<{ count: number }>(
      "select count(*)::int as count from public.bridge_titles where (id=$1 and merged_into_title_id is not null) or merged_into_title_id=$1",
      [titleId],
    ),
    sql.query<{ count: number }>(
      "select count(*)::int as count from public.bridge_creator_notifications n where exists (select 1 from public.bridge_titles t where t.id=$1 and t.legacy_id ~ '^[0-9]+$' and t.legacy_id::numeric = any(n.title_ids::numeric[]))",
      [titleId],
    ),
    sql.query<{ key: string; count: number }>(
      `select 'loopEmbeddings' as key, count(*)::int as count
         from public.loop_title_embeddings e join public.loop_titles l on l.id=e.title_id where l.bridge_title_id=$1
       union all
       select 'loopOrders', count(*)::int
         from public.loop_tvod_orders o join public.loop_titles l on l.id=o.title_id where l.bridge_title_id=$1
       union all
       select 'loopEntitlements', count(*)::int
         from public.loop_user_tvod_entitlements e join public.loop_titles l on l.id=e.title_id where l.bridge_title_id=$1
       union all
       select 'watchProgress', count(*)::int
         from public.loop_watch_progress w join public.loop_titles l on l.id=w.title_id where l.bridge_title_id=$1
       union all
       select 'watchlists', count(*)::int
         from public.loop_watchlists w join public.loop_titles l on l.id=w.title_id where l.bridge_title_id=$1`,
      [titleId],
    ),
  ]);
  return Object.fromEntries([
    ...counts,
    ...loopReferences.map((row) => [row.key, Number(row.count)] as const),
    ["creatorNotifications", Number(creatorNotifications[0]?.count ?? 0)] as const,
    ["mergeAliases", Number(aliases[0]?.count ?? 0)] as const,
    ["mergePointers", Number(mergePointers[0]?.count ?? 0)] as const,
    ["mergeAudits", Number(mergeAudits[0]?.count ?? 0)] as const,
  ]) as Record<string, number>;
}

export const listInternalTestRecords = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await requireTestRecordsAdmin(context.userId);
    const sql = await getSql();
    const titles = await sql<{
      id: string; name: string; status: string; owner_account_type: string;
      updated_at: string | Date; created_at: string | Date; archived_at: string | Date | null;
      archive_reason: string | null; previous_status: string | null;
      assets: number; rights_grants: number; legal_cases: number; qc_cases: number;
    }>`
      select t.id, t.name, t.status, t.owner_account_type, t.updated_at, t.created_at,
        t.archived_at, t.archive_reason, t.previous_status,
        (select count(*)::int from bridge_assets a where a.title_id=t.id) as assets,
        (select count(*)::int from bridge_rights_grants r where r.title_id=t.id) as rights_grants,
        (select count(*)::int from bridge_legal_cases l where l.title_id=t.id) as legal_cases,
        (select count(*)::int from bridge_qc_cases q where q.title_id=t.id) as qc_cases
      from bridge_titles t
      where t.is_internal_test = true
      order by (t.archived_at is not null), t.updated_at desc
      limit 500
    `;
    const records = await Promise.all(titles.map(async (title) => ({
      id: title.id, name: title.name, status: title.status, ownerAccountType: title.owner_account_type,
      createdAt: title.created_at instanceof Date ? title.created_at.toISOString() : String(title.created_at),
      updatedAt: title.updated_at instanceof Date ? title.updated_at.toISOString() : String(title.updated_at),
      archivedAt: title.archived_at ? (title.archived_at instanceof Date ? title.archived_at.toISOString() : String(title.archived_at)) : null,
      archiveReason: title.archive_reason, previousStatus: title.previous_status,
      assets: Number(title.assets), rightsGrants: Number(title.rights_grants),
      legalCases: Number(title.legal_cases), qcCases: Number(title.qc_cases),
      dependencies: { assets: Number(title.assets), rightsGrants: Number(title.rights_grants), legalCases: Number(title.legal_cases), qcCases: Number(title.qc_cases) },
    })));
    return { records };
  });

const archiveInput = z.object({ titleId: z.string().min(8), reason: z.string().trim().min(8).max(500) });

export const archiveInternalTestRecord = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(archiveInput)
  .handler(async ({ context, data }) => {
    const actor = await requireTestRecordsAdmin(context.userId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; name: string; status: string; is_internal_test: boolean; archived_at: string | null }>`
        select id, name, status, is_internal_test, archived_at
        from bridge_titles where id=${data.titleId} for update
      `;
      const title = rows[0];
      if (!title || !title.is_internal_test) throw new Error("Internal test record not found");
      if (title.archived_at) throw new Error("Record is already archived");
      if (title.status !== "DRAFT") throw new Error("Only DRAFT internal test records can be archived");
      const dependencies = await readDependencies(tx, title.id);
      const blocking = Object.entries(dependencies).filter(([, count]) => count > 0);
      if (blocking.length) throw new Error(`Archive blocked by dependencies: ${blocking.map(([key, count]) => `${key}=${count}`).join(", ")}`);
      const previousState = JSON.stringify({ status: title.status, isInternalTest: true });
      const newState = JSON.stringify({ archived: true, reason: data.reason });
      await tx`
        update bridge_titles set archived_at=now(), archived_by=${actor.userId},
          archive_reason=${data.reason}, previous_status=${title.status}, updated_at=now()
        where id=${title.id} and is_internal_test=true and archived_at is null
      `;
      await tx`
        insert into bridge_title_archive_events
          (title_id, action, actor_user_id, actor_role, organization_id, previous_state, new_state, reason, request_id)
        values (${title.id}, 'SOFT_ARCHIVE', ${actor.userId}, ${actor.internalRole},
          ${actor.organizationId ?? null}, ${previousState}::jsonb, ${newState}::jsonb, ${data.reason}, ${randomUUID()})
      `;
      await writeAudit({ actorUserId: actor.userId, action: "title.internal_test.soft_archive", entityType: "bridge_title", entityId: title.id, metadata: { reason: data.reason } }, tx);
      return { ok: true, titleId: title.id };
    });
  });

export const restoreInternalTestRecord = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    const actor = await requireTestRecordsAdmin(context.userId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; name: string; status: string; is_internal_test: boolean; archived_at: string | null; previous_status: string | null }>`
        select id, name, status, is_internal_test, archived_at, previous_status
        from bridge_titles where id=${data.titleId} for update
      `;
      const title = rows[0];
      if (!title || !title.is_internal_test || !title.archived_at) throw new Error("Archived internal test record not found");
      const restoredStatus = title.previous_status || "DRAFT";
      await tx`
        update bridge_titles set archived_at=null, archived_by=null, archive_reason=null,
          previous_status=null, status=${restoredStatus}, updated_at=now()
        where id=${title.id} and is_internal_test=true and archived_at is not null
      `;
      await tx`
        insert into bridge_title_archive_events
          (title_id, action, actor_user_id, actor_role, organization_id, previous_state, new_state, reason, request_id)
        values (${title.id}, 'RESTORE', ${actor.userId}, ${actor.internalRole},
          ${actor.organizationId ?? null},
          ${JSON.stringify({ archivedAt: title.archived_at, status: title.status })}::jsonb,
          ${JSON.stringify({ archived: false, status: restoredStatus })}::jsonb,
          'Administrative restoration of internal test record', ${randomUUID()})
      `;
      await writeAudit({ actorUserId: actor.userId, action: "title.internal_test.restore", entityType: "bridge_title", entityId: title.id, metadata: { restoredStatus } }, tx);
      return { ok: true, titleId: title.id, status: restoredStatus };
    });
  });

        and t.legacy_id::numeric = any(n.title_ids::numeric[])
    )
  `;
  return Object.fromEntries([...counts, ["mergeAliases", Number(aliases[0]?.count ?? 0)], ["mergeAudits", Number(mergeAudits[0]?.count ?? 0)]]) as Record<string, number>;
}

export const listInternalTestRecords = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await requireTestRecordsAdmin(context.userId);
    const sql = await getSql();
    const titles = await sql<{
      id: string; name: string; status: string; owner_account_type: string;
      updated_at: string | Date; created_at: string | Date; archived_at: string | Date | null;
      archive_reason: string | null; previous_status: string | null;
      assets: number; rights_grants: number; legal_cases: number; qc_cases: number;
    }>`
      select t.id, t.name, t.status, t.owner_account_type, t.updated_at, t.created_at,
        t.archived_at, t.archive_reason, t.previous_status,
        (select count(*)::int from bridge_assets a where a.title_id=t.id) as assets,
        (select count(*)::int from bridge_rights_grants r where r.title_id=t.id) as rights_grants,
        (select count(*)::int from bridge_legal_cases l where l.title_id=t.id) as legal_cases,
        (select count(*)::int from bridge_qc_cases q where q.title_id=t.id) as qc_cases
      from bridge_titles t
      where t.is_internal_test = true
      order by (t.archived_at is not null), t.updated_at desc
      limit 500
    `;
    const records = await Promise.all(titles.map(async (title) => ({
      id: title.id, name: title.name, status: title.status, ownerAccountType: title.owner_account_type,
      createdAt: title.created_at instanceof Date ? title.created_at.toISOString() : String(title.created_at),
      updatedAt: title.updated_at instanceof Date ? title.updated_at.toISOString() : String(title.updated_at),
      archivedAt: title.archived_at ? (title.archived_at instanceof Date ? title.archived_at.toISOString() : String(title.archived_at)) : null,
      archiveReason: title.archive_reason, previousStatus: title.previous_status,
      assets: Number(title.assets), rightsGrants: Number(title.rights_grants),
      legalCases: Number(title.legal_cases), qcCases: Number(title.qc_cases),
      dependencies: { assets: Number(title.assets), rightsGrants: Number(title.rights_grants), legalCases: Number(title.legal_cases), qcCases: Number(title.qc_cases) },
    })));
    return { records };
  });

const archiveInput = z.object({ titleId: z.string().min(8), reason: z.string().trim().min(8).max(500) });

export const archiveInternalTestRecord = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(archiveInput)
  .handler(async ({ context, data }) => {
    const actor = await requireTestRecordsAdmin(context.userId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; name: string; status: string; is_internal_test: boolean; archived_at: string | null }>`
        select id, name, status, is_internal_test, archived_at
        from bridge_titles where id=${data.titleId} for update
      `;
      const title = rows[0];
      if (!title || !title.is_internal_test) throw new Error("Internal test record not found");
      if (title.archived_at) throw new Error("Record is already archived");
      if (title.status !== "DRAFT") throw new Error("Only DRAFT internal test records can be archived");
      const dependencies = await readDependencies(tx, title.id);
      const blocking = Object.entries(dependencies).filter(([, count]) => count > 0);
      if (blocking.length) throw new Error(`Archive blocked by dependencies: ${blocking.map(([key, count]) => `${key}=${count}`).join(", ")}`);
      const previousState = JSON.stringify({ status: title.status, isInternalTest: true });
      const newState = JSON.stringify({ archived: true, reason: data.reason });
      await tx`
        update bridge_titles set archived_at=now(), archived_by=${actor.userId},
          archive_reason=${data.reason}, previous_status=${title.status}, updated_at=now()
        where id=${title.id} and is_internal_test=true and archived_at is null
      `;
      await tx`
        insert into bridge_title_archive_events
          (title_id, action, actor_user_id, actor_role, organization_id, previous_state, new_state, reason, request_id)
        values (${title.id}, 'SOFT_ARCHIVE', ${actor.userId}, ${actor.internalRole},
          ${actor.organizationId ?? null}, ${previousState}::jsonb, ${newState}::jsonb, ${data.reason}, ${randomUUID()})
      `;
      await writeAudit({ actorUserId: actor.userId, action: "title.internal_test.soft_archive", entityType: "bridge_title", entityId: title.id, metadata: { reason: data.reason } }, tx);
      return { ok: true, titleId: title.id };
    });
  });

export const restoreInternalTestRecord = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    const actor = await requireTestRecordsAdmin(context.userId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const rows = await tx<{ id: string; name: string; status: string; is_internal_test: boolean; archived_at: string | null; previous_status: string | null }>`
        select id, name, status, is_internal_test, archived_at, previous_status
        from bridge_titles where id=${data.titleId} for update
      `;
      const title = rows[0];
      if (!title || !title.is_internal_test || !title.archived_at) throw new Error("Archived internal test record not found");
      const restoredStatus = title.previous_status || "DRAFT";
      await tx`
        update bridge_titles set archived_at=null, archived_by=null, archive_reason=null,
          previous_status=null, status=${restoredStatus}, updated_at=now()
        where id=${title.id} and is_internal_test=true and archived_at is not null
      `;
      await tx`
        insert into bridge_title_archive_events
          (title_id, action, actor_user_id, actor_role, organization_id, previous_state, new_state, reason, request_id)
        values (${title.id}, 'RESTORE', ${actor.userId}, ${actor.internalRole},
          ${actor.organizationId ?? null},
          ${JSON.stringify({ archivedAt: title.archived_at, status: title.status })}::jsonb,
          ${JSON.stringify({ archived: false, status: restoredStatus })}::jsonb,
          'Administrative restoration of internal test record', ${randomUUID()})
      `;
      await writeAudit({ actorUserId: actor.userId, action: "title.internal_test.restore", entityType: "bridge_title", entityId: title.id, metadata: { restoredStatus } }, tx);
      return { ok: true, titleId: title.id, status: restoredStatus };
    });
  });
