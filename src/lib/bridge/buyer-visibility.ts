import { getSql } from "@/lib/db";

export type BuyerGateStatus = {
  qc: boolean; legal: boolean; ott: boolean; packaging: boolean; curation: boolean; delivery: boolean; publishable: boolean;
};

export async function getBuyerGateStatus(titleId: string): Promise<BuyerGateStatus> {
  const sql = await getSql();
  const rows = await sql<BuyerGateStatus>`
    select
      exists(
        select 1
        from bridge_titles t
        join bridge_qc_cases q on q.title_id=t.id and q.status='PASSED' and q.asset_version_id is not null
        join bridge_asset_versions av on av.id=q.asset_version_id and av.title_id=t.id and av.s3_key=t.master_key
        where t.id=${titleId}
          and exists (
            select 1 from jsonb_array_elements(
              case when jsonb_typeof(q.reviewer_findings)='array' then q.reviewer_findings else '[]'::jsonb end
            ) finding
            where finding->>'masterKey'=t.master_key and finding->>'posterKey'=t.poster_key
          )
          and not exists (select 1 from bridge_qc_cases newer where newer.title_id=t.id and newer.created_at>q.created_at)
      ) as qc,
      exists(
        select 1
        from bridge_rights_grants r
        join bridge_legal_cases l on l.title_id=r.title_id and l.status='APPROVED'
          and coalesce(l.evidence,'[]'::jsonb) @> jsonb_build_array(jsonb_build_object('grantId',r.id::text))
        join bridge_profiles reviewer on reviewer.user_id=l.reviewed_by
          and reviewer.internal_role='legal_reviewer' and reviewer.email_verified=true
        join bridge_title_legal_reviewer_assignments assignment on assignment.title_id=r.title_id
          and assignment.reviewer_user_id=l.reviewed_by and assignment.status='ACTIVE' and assignment.revoked_at is null
        where r.title_id=${titleId} and r.status='VALID'
          and r.window_start<=now() and r.window_end>now()
          and r.created_by is not null and r.created_by<>l.reviewed_by
          and l.reviewed_at is not null
          and exists (
            select 1 from jsonb_array_elements(
              case when jsonb_typeof(r.evidence)='array' then r.evidence else '[]'::jsonb end
            ) evidence
            where nullif(trim(evidence->>'agreementReference'),'') is not null
              and nullif(trim(evidence->>'ownershipReference'),'') is not null
              and jsonb_typeof(evidence->'commercialTerms')='object'
          )
          and l.reviewed_by<>(select owner_user_id from bridge_titles where id=${titleId})
          and not exists (
            select 1 from bridge_legal_cases newer
            where newer.title_id=r.title_id
              and coalesce(newer.evidence,'[]'::jsonb) @> jsonb_build_array(jsonb_build_object('grantId',r.id::text))
              and (newer.reviewed_at,newer.created_at)>(l.reviewed_at,l.created_at)
          )
          and not exists (
            select 1 from bridge_organization_memberships membership
            join bridge_titles t on t.id=r.title_id
            where t.owner_account_type='studio' and t.owner_organization_id is not null
              and membership.organization_id=t.owner_organization_id
              and membership.user_id=l.reviewed_by and membership.status='active'
          )
      ) as legal,
      exists(select 1 from bridge_title_gate_certifications g where g.title_id=${titleId} and g.ott_preparation_status='READY') as ott,
      exists(select 1 from bridge_title_gate_certifications g where g.title_id=${titleId} and g.packaging_status='COMPLETE') as packaging,
      exists(select 1 from bridge_title_gate_certifications g where g.title_id=${titleId} and g.curation_status='APPROVED') as curation,
      exists(select 1 from bridge_title_gate_certifications g where g.title_id=${titleId} and g.delivery_status='READY')
        and exists(select 1 from bridge_destination_packages p where p.title_id=${titleId} and p.readiness_state in ('READY','AUTHORIZED','DELIVERED')) as delivery,
      public.bridge_title_buyer_visibility(${titleId}) as publishable
  `;
  return rows[0] ?? {qc:false,legal:false,ott:false,packaging:false,curation:false,delivery:false,publishable:false};
}

export async function assertBuyerPublishable(titleId: string) {
  const sql = await getSql();
  await sql`select public.bridge_assert_buyer_publishable(${titleId})`;
}
