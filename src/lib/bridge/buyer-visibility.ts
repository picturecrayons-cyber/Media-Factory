import { getSql } from "@/lib/db";

export type BuyerGateStatus = {
  qc: boolean;
  legal: boolean;
  activeRights: boolean;
  rightsEvidence: boolean;
  rightsScope: boolean;
  ott: boolean;
  packaging: boolean;
  curation: boolean;
  delivery: boolean;
  authorizedPackage: boolean;
  publishable: boolean;
};

export async function getBuyerGateStatus(titleId: string): Promise<BuyerGateStatus> {
  const sql = await getSql();
  const rows = await sql<BuyerGateStatus>`
    select
      exists(select 1 from bridge_qc_cases q where q.title_id=${titleId} and q.status='PASSED') as qc,
      exists(select 1 from bridge_legal_cases l where l.title_id=${titleId} and l.status='APPROVED') as legal,
      exists(
        select 1 from bridge_rights_grants r
        where r.title_id=${titleId} and r.status='VALID'
          and r.window_start is not null and r.window_start <= now()
          and r.window_end is not null and r.window_end > now()
      ) as "activeRights",
      exists(
        select 1 from bridge_rights_grants r
        where r.title_id=${titleId} and r.status='VALID'
          and exists(
            select 1 from jsonb_array_elements(coalesce(r.evidence,'[]'::jsonb)) e
            where coalesce(e->>'type','') not in ('RIGHTS_BASIS','AUTHORIZATION_ATTESTATION')
          )
      ) as "rightsEvidence",
      exists(
        select 1 from bridge_rights_grants r
        where r.title_id=${titleId} and r.status='VALID'
          and jsonb_typeof(r.territories)='array' and jsonb_array_length(r.territories)>0
          and jsonb_typeof(r.languages)='array' and jsonb_array_length(r.languages)>0
          and jsonb_typeof(r.media)='array' and jsonb_array_length(r.media)>0
      ) as "rightsScope",
      exists(select 1 from bridge_title_gate_certifications g where g.title_id=${titleId} and g.ott_preparation_status='READY') as ott,
      exists(select 1 from bridge_title_gate_certifications g where g.title_id=${titleId} and g.packaging_status='COMPLETE') as packaging,
      exists(select 1 from bridge_title_gate_certifications g where g.title_id=${titleId} and g.curation_status='APPROVED') as curation,
      exists(select 1 from bridge_title_gate_certifications g where g.title_id=${titleId} and g.delivery_status='READY') as delivery,
      exists(
        select 1 from bridge_destination_packages p
        join bridge_rights_grants r on r.id=p.rights_grant_id and r.title_id=p.title_id and r.status='VALID'
        join bridge_qc_cases q on q.id=p.qc_case_id and q.title_id=p.title_id and q.status='PASSED'
        join bridge_legal_cases l on l.id=p.legal_case_id and l.title_id=p.title_id and l.status='APPROVED'
        where p.title_id=${titleId} and p.readiness_state in ('AUTHORIZED','DELIVERED') and p.authorized_at is not null
          and r.window_start is not null and r.window_start<=now()
          and r.window_end is not null and r.window_end>now()
      ) as "authorizedPackage",
      public.bridge_title_buyer_visibility(${titleId}) as publishable
  `;
  return rows[0] ?? {
    qc:false, legal:false, activeRights:false, rightsEvidence:false, rightsScope:false,
    ott:false, packaging:false, curation:false, delivery:false, authorizedPackage:false, publishable:false
  };
}

export async function assertBuyerPublishable(titleId: string) {
  const sql = await getSql();
  await sql`select public.bridge_assert_buyer_publishable(${titleId})`;
}
