import type { Sql } from "@/lib/db";

/**
 * Enforces the complete Licensing Ready release gate in the caller's transaction.
 * The selected rights grant, legal evidence, current QC findings, verified assets
 * and destination package must all refer to the same title and grant.
 */
export async function assertLicensingReady(titleId: string, grantId: string, sql: Sql) {
  const rows = await sql<{
    metadata_ok: boolean;
    master_language_ok: boolean;
    rights_ok: boolean;
    rights_evidence_ok: boolean;
    legal_ok: boolean;
    legal_evidence_ok: boolean;
    legal_documents_ok: boolean;
    qc_ok: boolean;
    screener_ok: boolean;
    master_ok: boolean;
    poster_ok: boolean;
    package_ok: boolean;
  }>`
    select
      (
        nullif(trim(t.name), '') is not null
        and nullif(trim(t.synopsis), '') is not null
        and nullif(trim(t.language), '') is not null
        and nullif(trim(t.master_language), '') is not null
        and t.content_type is not null
      ) as metadata_ok,
      exists (
        select 1 from bridge_asset_versions v
        where v.title_id=t.id and v.asset_group='VIDEO'
          and v.s3_key=t.master_key and v.language=t.master_language
          and v.processing_state='PASSED'
      ) as master_language_ok,
      exists (
        select 1 from bridge_rights_grants r
        where r.title_id = t.id and r.id = ${grantId}
          and r.grant_type = 'DISTRIBUTION' and r.status = 'VALID'
          and r.exclusivity = 'NON_EXCLUSIVE'
          and r.territories @> '["WORLDWIDE"]'::jsonb
          and r.languages @> jsonb_build_array(t.master_language)
          and r.media @> '["CRAYONS_LOOP","TVOD"]'::jsonb
          and r.window_start is not null and r.window_end is not null
          and r.window_start <= now() and r.window_start < r.window_end
          and r.window_end > now()
      ) as rights_ok,
      exists (
        select 1 from bridge_rights_grants r
        where r.title_id = t.id and r.id = ${grantId}
          and r.status = 'VALID' and r.grant_type = 'DISTRIBUTION'
          and exists (
            select 1 from jsonb_array_elements(r.evidence) e
            where length(trim(coalesce(e->>'agreementReference',''))) >= 8
              and length(trim(coalesce(e->>'ownershipReference',''))) >= 8
              and e->>'sublicensing' in ('ALLOWED','PROHIBITED','NEGOTIABLE')
              and e->>'promotionalRights' in ('INCLUDED','LIMITED','EXCLUDED')
              and jsonb_typeof(e->'commercialTerms'->'rightsOwnerSharePct') = 'number'
              and jsonb_typeof(e->'commercialTerms'->'distributorSharePct') = 'number'
              and (e->'commercialTerms'->>'rightsOwnerSharePct')::numeric between 0 and 100
              and (e->'commercialTerms'->>'distributorSharePct')::numeric between 0 and 100
              and (e->'commercialTerms'->>'rightsOwnerSharePct')::numeric
                + (e->'commercialTerms'->>'distributorSharePct')::numeric = 100
          )
      ) as rights_evidence_ok,
      exists (
        select 1 from bridge_legal_cases l
        join bridge_profiles reviewer on reviewer.user_id = l.reviewed_by
        where l.title_id = t.id and l.status = 'APPROVED'
          and reviewer.internal_role = 'super_admin'
          and l.reviewed_by is not null and l.reviewed_at is not null
          and exists (
            select 1 from jsonb_array_elements(l.evidence) e
            where e->>'grantId' = ${grantId}
              and jsonb_typeof(e->'acceptedEvidenceIds') = 'array'
              and jsonb_array_length(e->'acceptedEvidenceIds') >= 2
          )
      ) as legal_ok,
      exists (
        select 1 from bridge_legal_cases l
        where l.title_id = t.id
          and l.status = 'APPROVED'
          and exists (
            select 1 from jsonb_array_elements(l.evidence) e
            where e->>'grantId' = ${grantId}
              and jsonb_typeof(e->'acceptedEvidenceIds') = 'array'
              and jsonb_array_length(e->'acceptedEvidenceIds') >= 2
          )
          and exists (
            select 1 from jsonb_array_elements(l.evidence) e
            where coalesce(e->>'type', '') not in ('AUTHORIZATION_ATTESTATION', 'RIGHTS_BASIS')
          )
      ) as legal_evidence_ok,
      (
        exists (select 1 from bridge_title_legal_evidence e where e.title_id=t.id and e.rights_grant_id=${grantId}
          and e.evidence_type in ('DISTRIBUTION_AGREEMENT','RIGHTS_AGREEMENT') and e.upload_status='VERIFIED' and e.review_status='ACCEPTED')
        and exists (select 1 from bridge_title_legal_evidence e where e.title_id=t.id and e.rights_grant_id=${grantId}
          and e.evidence_type in ('CHAIN_OF_TITLE','AUTHORIZATION_LETTER') and e.upload_status='VERIFIED' and e.review_status='ACCEPTED')
      ) as legal_documents_ok,
      exists (
        select 1 from bridge_qc_cases q
        where q.title_id = t.id and q.status = 'PASSED'
          and exists (
            select 1 from jsonb_array_elements(q.reviewer_findings) finding
            where finding->>'masterKey' = t.master_key and finding->>'posterKey' = t.poster_key
          )
      ) as qc_ok,
      (
        exists (
          select 1 from bridge_assets a
          where a.title_id = t.id and a.kind = 'screener' and coalesce(a.byte_size, 0) > 0
            and coalesce(to_jsonb(a)->>'sha256', '') ~ '^[a-f0-9]{64}$'
            and coalesce(to_jsonb(a)->>'checksum_sha256', '') ~ '^[a-f0-9]{64}$'
        )
        or exists (
          select 1 from bridge_title_submission_intake i
          where i.title_id = t.id and i.screener_mode = 'SECURE_EXTERNAL'
            and lower(coalesce(i.screener_url, '')) like 'https://%'
        )
      ) as screener_ok,
      exists (
        select 1 from bridge_assets a
        where a.title_id = t.id and a.kind = 'master' and coalesce(a.byte_size, 0) > 0
          and t.master_key is not null and a.s3_key = t.master_key
          and coalesce(to_jsonb(a)->>'sha256', '') ~ '^[a-f0-9]{64}$'
          and coalesce(to_jsonb(a)->>'checksum_sha256', '') ~ '^[a-f0-9]{64}$'
      ) as master_ok,
      exists (
        select 1 from bridge_assets a
        where a.title_id = t.id and a.kind in ('poster', 'poster_vertical') and coalesce(a.byte_size, 0) > 0
          and t.poster_key is not null and a.s3_key = t.poster_key
          and coalesce(to_jsonb(a)->>'sha256', '') ~ '^[a-f0-9]{64}$'
          and coalesce(to_jsonb(a)->>'checksum_sha256', '') ~ '^[a-f0-9]{64}$'
      ) as poster_ok,
      exists (
        select 1 from bridge_destination_packages p
        where p.title_id = t.id and p.rights_grant_id = ${grantId}
          and p.readiness_state in ('READY', 'AUTHORIZED', 'DELIVERED')
          and exists (
            select 1 from bridge_qc_cases q
            where q.id = p.qc_case_id and q.title_id = t.id and q.status = 'PASSED'
              and exists (
                select 1 from jsonb_array_elements(q.reviewer_findings) finding
                where finding->>'masterKey' = t.master_key and finding->>'posterKey' = t.poster_key
              )
          )
      ) as package_ok
    from bridge_titles t
    where t.id = ${titleId}
    limit 1
  `;
  const row = rows[0];
  if (!row) throw new Error("Title not found");
  const missing = [
    ["metadata", row.metadata_ok],
    ["master language and passed master version", row.master_language_ok],
    ["rights grant", row.rights_ok],
    ["rights evidence", row.rights_evidence_ok],
    ["legal approval", row.legal_ok],
    ["legal evidence", row.legal_evidence_ok],
    ["verified agreement and chain-of-title documents", row.legal_documents_ok],
    ["QC pass", row.qc_ok],
    ["private screener", row.screener_ok],
    ["verified master", row.master_ok],
    ["required artwork", row.poster_ok],
    ["destination package", row.package_ok],
  ].filter(([, ok]) => !ok).map(([name]) => name);
  if (missing.length) {
    throw new Error(`LICENSING_READY blocked: ${missing.join(", ")}`);
  }
  await sql`
    update bridge_titles
    set rights_submission_status = 'READY', updated_at = now()
    where id = ${titleId}
  `;
}
