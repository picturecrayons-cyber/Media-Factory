-- Narrow public catalogue visibility gate.
-- SECURITY DEFINER is limited to a boolean decision; callers cannot retrieve protected rows.
-- Fixed search_path and fully qualified relation names are mandatory.
create or replace function public.bridge_public_catalogue_visibility(p_title_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.bridge_titles t
    join public.bridge_title_gate_certifications g on g.title_id = t.id
    where t.id = p_title_id
      and t.status in ('LIVE_FOR_BUYERS','IN_NEGOTIATION','LICENSED','DELIVERED')
      and t.merged_into_title_id is null
      and t.record_classification = 'PRODUCTION'
      and not exists (
        select 1 from public.bridge_title_controls c
        where c.title_id = t.id and c.control_state in ('HOLD','BLOCK')
      )
      and exists (
        select 1 from public.bridge_qc_cases q
        where q.title_id=t.id and q.status='PASSED'
          and q.reviewer_findings->0->>'masterKey'=t.master_key
          and q.reviewer_findings->0->>'posterKey'=t.poster_key
      )
      and exists (
        select 1 from public.bridge_rights_grants rg
        join public.bridge_legal_cases lc
          on lc.title_id=rg.title_id
         and lc.status='APPROVED'
         and lc.evidence @> jsonb_build_array(jsonb_build_object('grantId', rg.id::text))
        where rg.title_id=t.id
          and rg.status='VALID'
          and rg.window_start is not null
          and rg.window_end is not null
          and rg.window_start<=now()
          and rg.window_end>=now()
          and jsonb_typeof(rg.territories)='array'
          and jsonb_array_length(rg.territories)>0
          and jsonb_typeof(rg.languages)='array'
          and rg.languages @> jsonb_build_array(t.language)
          and jsonb_typeof(rg.media)='array'
          and jsonb_array_length(rg.media)>0
      )
      and g.ott_preparation_status='READY'
      and g.packaging_status='COMPLETE'
      and g.curation_status='APPROVED'
      and g.delivery_status='READY'
      and exists (
        select 1 from public.bridge_destination_packages dp
        where dp.title_id=t.id
          and dp.readiness_state in ('READY','AUTHORIZED','DELIVERED')
      )
  );
$function$;

revoke all on function public.bridge_public_catalogue_visibility(text) from public;
revoke all on function public.bridge_public_catalogue_visibility(text) from anon;
revoke all on function public.bridge_public_catalogue_visibility(text) from authenticated;
grant execute on function public.bridge_public_catalogue_visibility(text) to anon, authenticated, service_role;

comment on function public.bridge_public_catalogue_visibility(text) is
  'Narrow public catalogue boolean gate. Does not return title rows or grant screener/licence access.';
