-- Fail closed: only explicitly Production-classified finished films may enter buyer visibility.
-- Existing publication gates remain unchanged; this adds the classification boundary at the DB function.
create or replace function public.bridge_title_buyer_visibility(p_title_id text)
returns boolean
language sql
stable
set search_path = public
as $$
  select exists (
    select 1
    from public.bridge_titles t
    join public.bridge_title_gate_certifications g on g.title_id = t.id
    where t.id = p_title_id
      and coalesce(t.record_classification, 'PRODUCTION') = 'PRODUCTION'
      and coalesce(t.submission_type, 'finished_film') = 'finished_film'
      and t.status in ('LIVE_FOR_BUYERS','IN_NEGOTIATION','LICENSED','DELIVERED')
      and exists (select 1 from public.bridge_qc_cases q where q.title_id=t.id and q.status='PASSED')
      and exists (select 1 from public.bridge_legal_cases l where l.title_id=t.id and l.status='APPROVED')
      and g.ott_preparation_status='READY'
      and g.packaging_status='COMPLETE'
      and g.curation_status='APPROVED'
      and g.delivery_status='READY'
      and exists (
        select 1 from public.bridge_destination_packages p
        where p.title_id=t.id and p.readiness_state in ('READY','AUTHORIZED','DELIVERED')
      )
  );
$$;
