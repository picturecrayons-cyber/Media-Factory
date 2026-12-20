import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { canAccessAdminWorkstations } from "./rbac";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { licensingReadiness, type LicensingChecks } from "./licensing-readiness";

// Server-side canonical licensing readiness for the CMS. Same predicates as
// assertLicensingReady in titles.ts, batched per title, plus the grant must
// cover the title's own language (a Malayalam grant never makes the Telugu
// title ready) and its window must be active now.
export const listCmsLicensingStatus = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!canAccessAdminWorkstations(actor)) throw new Error("Forbidden");
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      status: string;
      metadata_ok: boolean;
      rights_ok: boolean;
      rights_evidence_ok: boolean;
      legal_ok: boolean;
      legal_evidence_ok: boolean;
      qc_ok: boolean;
      screener_ok: boolean;
      master_ok: boolean;
      poster_ok: boolean;
      package_ok: boolean;
    }>`
      select
        t.id,
        t.status,
        (
          nullif(trim(t.name), '') is not null
          and nullif(trim(t.synopsis), '') is not null
          and nullif(trim(t.language), '') is not null
          and t.content_type is not null
        ) as metadata_ok,
        exists (
          select 1 from bridge_rights_grants r
          where r.title_id = t.id
            and r.status = 'VALID'
            and jsonb_array_length(r.territories) > 0
            and jsonb_array_length(r.media) > 0
            and exists (
              select 1 from jsonb_array_elements_text(r.languages) lang
              where lower(lang) in (lower(t.language), 'all', '*')
            )
            and r.window_start is not null
            and r.window_start <= now()
            and (r.window_end is null or r.window_end > now())
        ) as rights_ok,
        exists (
          select 1 from bridge_rights_grants r
          where r.title_id = t.id
            and r.status = 'VALID'
            and jsonb_array_length(r.territories) > 0
            and jsonb_array_length(r.media) > 0
            and exists (
              select 1 from jsonb_array_elements_text(r.languages) lang
              where lower(lang) in (lower(t.language), 'all', '*')
            )
            and r.window_start is not null
            and r.window_start <= now()
            and (r.window_end is null or r.window_end > now())
            and exists (
              select 1 from jsonb_array_elements(r.evidence) e
              where coalesce(e->>'type', '') not in ('RIGHTS_BASIS', 'AUTHORIZATION_ATTESTATION')
            )
        ) as rights_evidence_ok,
        coalesce((
          select l.status = 'APPROVED' from bridge_legal_cases l
          where l.title_id = t.id
          order by l.created_at desc limit 1
        ), false) as legal_ok,
        coalesce((
          select l.status = 'APPROVED' and exists (
              select 1 from jsonb_array_elements(l.evidence) e
              where coalesce(e->>'type', '') not in ('AUTHORIZATION_ATTESTATION', 'RIGHTS_BASIS')
            )
          from bridge_legal_cases l
          where l.title_id = t.id
          order by l.created_at desc limit 1
        ), false) as legal_evidence_ok,
        coalesce((
          select q.status = 'PASSED'
            and not exists (
              select 1 from bridge_assets a
              where a.title_id = t.id
                and greatest(a.created_at, coalesce((to_jsonb(a)->>'updated_at')::timestamptz, a.created_at), coalesce(a.storage_verified_at, a.created_at)) > q.created_at
                and (
                  (a.kind = 'master' and t.master_key is not null
                    and (a.s3_key = t.master_key or a.verified_object_key = t.master_key
                      or a.s3_key || '.verified/' || a.id::text = t.master_key))
                  or (a.kind in ('poster', 'poster_vertical') and t.poster_key is not null
                    and (a.s3_key = t.poster_key or a.verified_object_key = t.poster_key
                      or a.s3_key || '.verified/' || a.id::text = t.poster_key))
                )
            )
            and not exists (
              select 1 from bridge_audit_logs au
              join bridge_assets a on a.id::text = au.entity_id
              where au.action = 'asset.upload_verified'
                and au.created_at > q.created_at
                and a.title_id = t.id
                and (
                  (a.kind = 'master' and t.master_key is not null
                    and (a.s3_key = t.master_key or a.verified_object_key = t.master_key
                      or a.s3_key || '.verified/' || a.id::text = t.master_key))
                  or (a.kind in ('poster', 'poster_vertical') and t.poster_key is not null
                    and (a.s3_key = t.poster_key or a.verified_object_key = t.poster_key
                      or a.s3_key || '.verified/' || a.id::text = t.poster_key))
                )
            )
          from bridge_qc_cases q
          where q.title_id = t.id
          order by q.created_at desc limit 1
        ), false) as qc_ok,
        exists (
          select 1 from bridge_assets a
          where a.title_id = t.id and a.kind = 'screener' and coalesce(a.byte_size, 0) > 0
            and (not (to_jsonb(a) ? 'archived_at') or to_jsonb(a)->>'archived_at' is null)
        ) as screener_ok,
        exists (
          select 1 from bridge_assets a
          where a.title_id = t.id and a.kind = 'master' and coalesce(a.byte_size, 0) > 0
            and (not (to_jsonb(a) ? 'archived_at') or to_jsonb(a)->>'archived_at' is null)
            and t.master_key is not null
            and (a.s3_key = t.master_key or a.verified_object_key = t.master_key
              or a.s3_key || '.verified/' || a.id::text = t.master_key)
        ) as master_ok,
        exists (
          select 1 from bridge_assets a
          where a.title_id = t.id and a.kind in ('poster', 'poster_vertical') and coalesce(a.byte_size, 0) > 0
            and (not (to_jsonb(a) ? 'archived_at') or to_jsonb(a)->>'archived_at' is null)
            and t.poster_key is not null
            and (a.s3_key = t.poster_key or a.verified_object_key = t.poster_key
              or a.s3_key || '.verified/' || a.id::text = t.poster_key)
        ) as poster_ok,
        exists (
          select 1 from bridge_destination_packages p
          where p.title_id = t.id and p.readiness_state in ('HOLD', 'READY', 'AUTHORIZED', 'DELIVERED')
        ) as package_ok
      from bridge_titles t
      order by t.updated_at desc
      limit 200
    `;
    const titles = rows.map((row) => {
      const checks: LicensingChecks = {
        metadata: row.metadata_ok,
        rightsGrant: row.rights_ok,
        rightsEvidence: row.rights_evidence_ok,
        legalApproval: row.legal_ok,
        legalEvidence: row.legal_evidence_ok,
        qcPass: row.qc_ok,
        privateScreener: row.screener_ok,
        verifiedMaster: row.master_ok,
        requiredArtwork: row.poster_ok,
        destinationPackage: row.package_ok,
      };
      return { id: row.id, storedStatus: row.status, ...licensingReadiness(row.status, checks) };
    });
    return { titles };
  });
