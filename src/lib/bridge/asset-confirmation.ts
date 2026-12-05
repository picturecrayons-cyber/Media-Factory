import type { Sql } from "../db.ts";
import { isMissingOrganizationSchemaError } from "./workspace-schema.ts";

/** Persist a verified HeadObject result, title reference and audit event atomically. */
export async function persistVerifiedAsset(sql: Pick<Sql, "query">, opts: {
  assetId: string;
  actorUserId: string;
  internalActor: boolean;
  titleId: string;
  kind: string;
  byteSize: number;
  contentType: string | null;
  checksum: string | null;
  sourceKey: string;
  sealedKey: string;
}): Promise<boolean> {
  if (!Number.isSafeInteger(opts.byteSize) || opts.byteSize <= 0) throw new Error("Uploaded object is empty");
  // Owner and internal confirmation must not reference the optional Studio
  // organization tables. Production can persist a verified asset before
  // migration 0021 is applied. PostgreSQL plans the whole statement, so an
  // unused OR branch still fails when that relation is absent.
  if (await persistVerifiedAssetScoped(sql, opts, false)) return true;
  try {
    return await persistVerifiedAssetScoped(sql, opts, true);
  } catch (error) {
    if (isMissingOrganizationSchemaError(error)) return false;
    throw error;
  }
}

async function persistVerifiedAssetScoped(
  sql: Pick<Sql, "query">,
  opts: {
    assetId: string;
    actorUserId: string;
    internalActor: boolean;
    titleId: string;
    kind: string;
    byteSize: number;
    contentType: string | null;
    checksum: string | null;
    sourceKey: string;
    sealedKey: string;
  },
  studioScope: boolean,
): Promise<boolean> {
  const studioPredicate = studioScope ? `
              or (
                t.owner_account_type = 'studio'
                and exists (
                  select 1
                  from bridge_profiles p
                  join bridge_organization_memberships m
                    on m.user_id = p.user_id
                   and m.status = 'active'
                  join bridge_organizations o
                    on o.id = m.organization_id
                   and o.status = 'active'
                  where p.user_id = $4
                    and p.account_type = 'studio'
                    and p.email_verified = true
                    and t.owner_organization_id = m.organization_id
                )
              )` : "";
  const rows = await sql.query<{ entity_id: string }>(`
    with verified as (
      update bridge_assets a set byte_size = $1, content_type = coalesce($2, a.content_type), s3_key = $6
      where a.id = $3 and a.created_by = $4 and a.byte_size is null and a.s3_key = $7
        and a.title_id = $8
        and exists (
          select 1
          from bridge_titles t
          where t.id = a.title_id
            and t.status in ('DRAFT','UPLOADING','PREPARING')
            and (
              $5
              or t.owner_user_id = $4
              ${studioPredicate}
            )
        )
      returning a.id, a.title_id, a.kind, a.s3_key
    ), title_set as (
      update bridge_titles t set
        poster_key = case when v.kind in ('poster', 'poster_vertical') then v.s3_key else t.poster_key end,
        master_key = case when v.kind = 'master' then v.s3_key else t.master_key end,
        updated_at = now()
      from verified v where t.id = v.title_id returning t.id
    ), production_register as (
      -- The verified Bridge asset is the source of truth. Register a reference
      -- in Production in the same statement; never ask the owner to upload twice.
      insert into bridge_production_assets
        (title_id, category, file_name, file_path, file_size, content_type, tags)
      select
        v.title_id,
        case
          when v.kind in ('master', 'screener') then 'raw_video'
          when v.kind in ('poster', 'poster_vertical', 'poster_horizontal', 'thumbnail') then 'stills'
          else 'documents'
        end,
        $10::text,
        v.s3_key,
        $1,
        $2,
        jsonb_build_object(
          'source_asset_id', v.id,
          'source_kind', v.kind,
          'checksum', $9::text,
          'verified', true
        )
      from verified v
      join title_set t on t.id = v.title_id
      where not exists (
        select 1 from bridge_production_assets existing
        where existing.title_id = v.title_id
          and existing.tags->>'source_asset_id' = v.id
      )
      returning id
    )
    insert into bridge_audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
    select $4, 'asset.upload_verified', 'bridge_asset', v.id,
      jsonb_build_object(
        'titleId', v.title_id,
        'kind', v.kind,
        'byteSize', $1,
        'checksum', $9::text,
        'productionRegistered', exists (select 1 from production_register)
      )
    from verified v join title_set t on t.id = v.title_id
    returning entity_id
  `, [
    opts.byteSize,
    opts.contentType,
    opts.assetId,
    opts.actorUserId,
    opts.internalActor,
    opts.sealedKey,
    opts.sourceKey,
    opts.titleId,
    opts.checksum,
    opts.sourceKey.split("/").filter(Boolean).at(-1) || opts.assetId,
  ]);
  return Boolean(rows[0]);
}
