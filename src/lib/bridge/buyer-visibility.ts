import { getSql } from "@/lib/db";

export type BuyerGateStatus = {
  qc: boolean; legal: boolean; ott: boolean; packaging: boolean; curation: boolean; delivery: boolean; publishable: boolean;
};

export async function getBuyerGateStatus(titleId: string): Promise<BuyerGateStatus> {
  const sql = await getSql();
  const rows = await sql<BuyerGateStatus>`
    select
      exists(select 1 from bridge_qc_cases q where q.title_id=${titleId} and q.status='PASSED') as qc,
      exists(select 1 from bridge_legal_cases l where l.title_id=${titleId} and l.status='APPROVED') as legal,
      exists(select 1 from bridge_title_gate_certifications g where g.title_id=${titleId} and g.ott_preparation_status='READY') as ott,
      exists(select 1 from bridge_title_gate_certifications g where g.title_id=${titleId} and g.packaging_status='COMPLETE') as packaging,
      exists(select 1 from bridge_title_gate_certifications g where g.title_id=${titleId} and g.curation_status='APPROVED') as curation,
      exists(select 1 from bridge_title_gate_certifications g where g.title_id=${titleId} and g.delivery_status='READY')
        and exists(select 1 from bridge_destination_packages p where p.title_id=${titleId} and p.readiness_state in ('READY','AUTHORIZED','DELIVERED')) as delivery,
      public.bridge_title_buyer_visibility(${titleId}) as publishable
  `;
  return rows[0] ?? {qc:false,legal:false,ott:false,packaging:false,curation:false,delivery:false,publishable:false};
}

export async function listBuyerMarketplaceEligible(titleIds: string[]): Promise<Set<string>> {
  if (titleIds.length === 0) return new Set();
  const sql = await getSql();
  const rows = await sql<{ id: string }>`
    select distinct t.id
    from bridge_titles t
    join bridge_rights_grants r
      on r.title_id = t.id
     and r.status = 'VALID'
     and r.window_start is not null
     and r.window_start <= now()
     and r.window_end is not null
     and r.window_end > now()
    where t.id = any(${titleIds})
      and t.status in ('LIVE_FOR_BUYERS','IN_NEGOTIATION','LICENSED','DELIVERED')
      and case when jsonb_typeof(r.territories) = 'array'
        then jsonb_array_length(r.territories) > 0 else false end
      and case when jsonb_typeof(r.languages) = 'array'
        then jsonb_array_length(r.languages) > 0 else false end
      and case when jsonb_typeof(r.media) = 'array'
        then jsonb_array_length(r.media) > 0 else false end
      and case when jsonb_typeof(r.evidence) = 'array' then exists (
        select 1 from jsonb_array_elements(r.evidence) evidence_item
        where coalesce(evidence_item->>'type','') not in ('AUTHORIZATION_ATTESTATION','RIGHTS_BASIS')
      ) else false end
      and exists (
        select 1 from bridge_legal_cases l
        where l.title_id = t.id and l.status = 'APPROVED'
          and case when jsonb_typeof(l.evidence) = 'array' then exists (
            select 1 from jsonb_array_elements(l.evidence) legal_item
            where legal_item->>'grantId' = r.id::text
              and coalesce(legal_item->>'type','') not in ('AUTHORIZATION_ATTESTATION','RIGHTS_BASIS')
          ) else false end
      )
      and exists (
        select 1 from bridge_qc_cases q
        where q.title_id = t.id and q.status = 'PASSED'
          and q.reviewer_findings->0->>'masterKey' = t.master_key
          and q.reviewer_findings->0->>'posterKey' = t.poster_key
      )
      and exists (
        select 1 from bridge_title_gate_certifications g
        where g.title_id = t.id
          and g.ott_preparation_status = 'READY'
          and g.packaging_status = 'COMPLETE'
          and g.curation_status = 'APPROVED'
          and g.delivery_status = 'READY'
      )
      and exists (
        select 1 from bridge_destination_packages p
        where p.title_id = t.id and p.readiness_state in ('READY','AUTHORIZED','DELIVERED')
      )
  `;
  return new Set(rows.map((row) => row.id));
}

export function filterEligibleBuyerTitles<T extends { id: string }>(
  candidates: T[],
  eligibleIds: Set<string>,
  limit = 200,
): T[] {
  return candidates.filter((candidate) => eligibleIds.has(candidate.id)).slice(0, limit);
}

export async function isBuyerMarketplaceEligible(titleId: string): Promise<boolean> {
  return (await listBuyerMarketplaceEligible([titleId])).has(titleId);
}

export async function assertBuyerPublishable(titleId: string) {
  const sql = await getSql();
  await sql`select public.bridge_assert_buyer_publishable(${titleId})`;
  if (!(await isBuyerMarketplaceEligible(titleId))) {
    throw new Error("TITLE_NOT_MARKETPLACE_ELIGIBLE: verified active rights, linked legal evidence, current QC, packaging and delivery readiness are required.");
  }
}
