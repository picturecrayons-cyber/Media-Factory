import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "@/lib/bridge/guards";
import { requireVerifiedActor } from "@/lib/bridge/session";
import { assertSuperAdminAuditAccess } from "./title-audit-policy";

type AuditTitleRow = {
  id: string;
  name: string;
  status: string;
  owner_account_type: string;
  submission_type: string | null;
  archived_at: string | null;
  merged_into_title_id: string | null;
};

type DependencyRelation = {
  schema_name: string;
  table_name: string;
  column_name: string;
};

type DependencyRow = {
  title_id: string;
  relation: string;
};

type AssetRow = {
  asset_id: string;
  title_id: string;
  kind: string;
  content_type: string | null;
  byte_size: string | null;
  storage_tier: string | null;
  storage_business_state: string | null;
  legal_hold: boolean;
  commercial_hold: boolean;
  legacy_key_present: boolean;
  provider_present: boolean;
  bucket_present: boolean;
  verified_key_present: boolean;
  verified_at: string | null;
  sha256_present: boolean;
};

type StatusCount = {
  title_id: string;
  status: string;
  count: number;
};

type AuditHistoryCount = {
  title_id: string;
  relation: string;
  count: number;
};

function quoteIdentifier(value: string): string {
  if (!/^[a-z_][a-z0-9_]*$/i.test(value)) {
    throw new Error("Unexpected database identifier in dependency metadata");
  }
  return `"${value}"`;
}

export const listTestTitleAuditRecords = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertSuperAdminAuditAccess(actor.internalRole);

    const sql = await getSql();
    const titles = await sql<AuditTitleRow>`
      select id, name, status, owner_account_type, submission_type,
        archived_at::text, merged_into_title_id
      from public.bridge_titles
      where lower(name) like 'test%'
         or lower(name) like '% test%'
      order by lower(name), id
      limit 200
    `;

    if (titles.length === 0) {
      return {
        titles: [],
        summary: {
          titleCount: 0,
          assetCount: 0,
          assetsWithCompleteOciProvenance: 0,
          assetsWithMissingOciProvenance: 0,
        },
      };
    }

    const titleIds = titles.map((title) => title.id);
    const relations = await sql<DependencyRelation>`
      select distinct ns.nspname as schema_name,
        cls.relname as table_name,
        att.attname as column_name
      from pg_class cls
      join pg_namespace ns on ns.oid = cls.relnamespace
      join pg_attribute att on att.attrelid = cls.oid
      where ns.nspname in ('public', 'bridge_private')
        and cls.relkind in ('r', 'p')
        and not cls.relispartition
        and att.attnum > 0
        and not att.attisdropped
        and (
          att.attname in ('title_id', 'bridge_title_id')
          or exists (
            select 1
            from pg_constraint fk
            where fk.contype = 'f'
              and fk.conrelid = cls.oid
              and att.attnum = any(fk.conkey)
              and fk.confrelid = 'public.bridge_titles'::regclass
          )
        )
      order by ns.nspname, cls.relname, att.attname
    `;

    const dependencyQueries = relations.flatMap((relation) => {
      // Append-only archive events and the initial DRAFT-created event are
      // retained history, not dependencies that make an otherwise clean draft
      // ineligible for archive. Match the server-side archive scanner.
      if (
        relation.schema_name === "public" &&
        relation.table_name === "bridge_title_archive_events"
      ) {
        return [];
      }
      const schema = quoteIdentifier(relation.schema_name);
      const table = quoteIdentifier(relation.table_name);
      const column = quoteIdentifier(relation.column_name);
      const label = `${relation.schema_name}.${relation.table_name}.${relation.column_name}`.replace(/'/g, "''");
      const initialDraftEventFilter =
        relation.schema_name === "public" &&
        relation.table_name === "bridge_title_events" &&
        relation.column_name === "title_id"
          ? " and not (from_status is null and to_status = 'DRAFT')"
          : "";
      return [`select '${label}'::text as relation, ${column}::text as title_id
        from ${schema}.${table}
        where ${column}::text = any($1::text[])${initialDraftEventFilter}`];
    });
    const dependencySql = dependencyQueries.join("\nunion all\n");

    const dependencyRows = dependencySql
      ? await sql.query<DependencyRow>(dependencySql, [titleIds])
      : [];

    const auditHistoryRows = await sql<AuditHistoryCount>`
      select title_id, 'public.bridge_title_events.title_id'::text as relation,
        count(*)::int as count
      from public.bridge_title_events
      where title_id = any(${titleIds}::text[])
        and from_status is null and to_status = 'DRAFT'
      group by title_id
      union all
      select title_id, 'public.bridge_title_archive_events.title_id'::text as relation,
        count(*)::int as count
      from public.bridge_title_archive_events
      where title_id = any(${titleIds}::text[])
      group by title_id
    `;

    const assetRows = await sql<AssetRow>`
      select a.id as asset_id, a.title_id, a.kind, a.content_type,
        a.byte_size::text as byte_size, a.storage_tier, a.storage_business_state,
        coalesce(a.legal_hold, false) as legal_hold,
        coalesce(a.commercial_hold, false) as commercial_hold,
        (a.s3_key is not null and btrim(a.s3_key) <> '') as legacy_key_present,
        (a.storage_provider is not null and btrim(a.storage_provider) <> '') as provider_present,
        (a.storage_bucket is not null and btrim(a.storage_bucket) <> '') as bucket_present,
        (a.verified_object_key is not null and btrim(a.verified_object_key) <> '') as verified_key_present,
        a.storage_verified_at::text as verified_at,
        (a.checksum_sha256 is not null and btrim(a.checksum_sha256) <> '') as sha256_present
      from public.bridge_assets a
      where a.title_id = any(${titleIds}::text[])
      order by a.title_id, a.created_at, a.id
    `;

    const legalCounts = await sql<StatusCount>`
      select title_id, status, count(*)::int as count
      from public.bridge_legal_cases
      where title_id = any(${titleIds}::text[])
      group by title_id, status
    `;
    const rightsCounts = await sql<StatusCount>`
      select title_id, status, count(*)::int as count
      from public.bridge_rights_grants
      where title_id = any(${titleIds}::text[])
      group by title_id, status
    `;

    const dependencyMap = new Map<string, Map<string, number>>();
    for (const row of dependencyRows) {
      const titleMap = dependencyMap.get(row.title_id) ?? new Map<string, number>();
      titleMap.set(row.relation, (titleMap.get(row.relation) ?? 0) + 1);
      dependencyMap.set(row.title_id, titleMap);
    }
    const auditHistoryMap = new Map<string, Array<{ relation: string; count: number }>>();
    for (const row of auditHistoryRows) {
      const current = auditHistoryMap.get(row.title_id) ?? [];
      current.push({ relation: row.relation, count: row.count });
      auditHistoryMap.set(row.title_id, current);
    }

    const assetsByTitle = new Map<string, AssetRow[]>();
    for (const asset of assetRows) {
      const current = assetsByTitle.get(asset.title_id) ?? [];
      current.push(asset);
      assetsByTitle.set(asset.title_id, current);
    }

    const statusesByTitle = (rows: StatusCount[]) => {
      const map = new Map<string, Record<string, number>>();
      for (const row of rows) {
        const current = map.get(row.title_id) ?? {};
        current[row.status] = row.count;
        map.set(row.title_id, current);
      }
      return map;
    };
    const legalByTitle = statusesByTitle(legalCounts);
    const rightsByTitle = statusesByTitle(rightsCounts);

    const records = titles.map((title) => {
      const assets = assetsByTitle.get(title.id) ?? [];
      const dependencies = Array.from(dependencyMap.get(title.id) ?? new Map())
        .map(([relation, count]) => ({ relation, count }))
        .sort((a, b) => a.relation.localeCompare(b.relation));
      const completeAssets = assets.filter((asset) =>
        asset.provider_present && asset.bucket_present &&
        asset.verified_key_present && Boolean(asset.verified_at) &&
        asset.sha256_present
      ).length;
      return {
        id: title.id,
        name: title.name,
        status: title.status,
        ownerAccountType: title.owner_account_type,
        submissionType: title.submission_type,
        archivedAt: title.archived_at,
        mergedIntoTitleId: title.merged_into_title_id,
        assets,
        assetCount: assets.length,
        completeOciProvenanceCount: completeAssets,
        missingOciProvenanceCount: assets.length - completeAssets,
        dependencies,
        dependencyCount: dependencies.reduce((total, item) => total + item.count, 0),
        retainedAuditHistory: auditHistoryMap.get(title.id) ?? [],
        legalStatuses: legalByTitle.get(title.id) ?? {},
        rightsStatuses: rightsByTitle.get(title.id) ?? {},
      };
    });

    const assetCount = assetRows.length;
    const assetsWithCompleteOciProvenance = assetRows.filter((asset) =>
      asset.provider_present && asset.bucket_present &&
      asset.verified_key_present && Boolean(asset.verified_at) &&
      asset.sha256_present
    ).length;

    return {
      titles: records,
      summary: {
        titleCount: records.length,
        assetCount,
        assetsWithCompleteOciProvenance,
        assetsWithMissingOciProvenance: assetCount - assetsWithCompleteOciProvenance,
      },
    };
  });
