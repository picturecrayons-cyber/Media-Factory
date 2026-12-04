-- Buyer publication must be backed by a current rights grant and an authorized package.
-- Additive, fail-closed correction: no title or rights records are modified.
create or replace function public.bridge_title_buyer_visibility(p_title_id text)
returns boolean
language sql
stable
as $$
  select exists (
    select 1
    from public.bridge_titles t
    join public.bridge_title_gate_certifications g on g.title_id = t.id
    where t.id = p_title_id
      and t.status in ('LIVE_FOR_BUYERS','IN_NEGOTIATION','LICENSED','DELIVERED')
      and exists (
        select 1 from public.bridge_qc_cases q
        where q.title_id = t.id and q.status = 'PASSED'
      )
      and exists (
        select 1 from public.bridge_legal_cases l
        where l.title_id = t.id and l.status = 'APPROVED'
      )
      and exists (
        select 1
        from public.bridge_rights_grants r
        where r.title_id = t.id
          and r.status = 'VALID'
          and r.window_start is not null
          and r.window_start <= now()
          and r.window_end is not null
          and r.window_end > now()
          and jsonb_typeof(r.territories) = 'array'
          and jsonb_array_length(r.territories) > 0
          and jsonb_typeof(r.languages) = 'array'
          and jsonb_array_length(r.languages) > 0
          and jsonb_typeof(r.media) = 'array'
          and jsonb_array_length(r.media) > 0
          and exists (
            select 1
            from jsonb_array_elements(coalesce(r.evidence, '[]'::jsonb)) e
            where coalesce(e->>'type', '') not in ('RIGHTS_BASIS', 'AUTHORIZATION_ATTESTATION')
          )
          and exists (
            select 1
            from public.bridge_destination_packages p
            join public.bridge_qc_cases q on q.id = p.qc_case_id
              and q.title_id = t.id and q.status = 'PASSED'
            join public.bridge_legal_cases l on l.id = p.legal_case_id
              and l.title_id = t.id and l.status = 'APPROVED'
            where p.title_id = t.id
              and p.rights_grant_id = r.id
              and p.readiness_state in ('AUTHORIZED','DELIVERED')
              and p.authorized_at is not null
          )
      )
      and g.ott_preparation_status = 'READY'
      and g.packaging_status = 'COMPLETE'
      and g.curation_status = 'APPROVED'
      and g.delivery_status = 'READY'
  );
$$;

create or replace function public.bridge_assert_buyer_publishable(p_title_id text)
returns void
language plpgsql
stable
as $$
begin
  if not public.bridge_title_buyer_visibility(p_title_id) then
    raise exception 'TITLE_NOT_BUYER_PUBLISHABLE: active rights, linked QC/legal approvals, six certification gates and an authorized destination package are required';
  end if;
end;
$$;

comment on function public.bridge_title_buyer_visibility(text) is
  'Fail-closed Buyer visibility: lifecycle, QC, Legal, active scoped rights, six certification gates and linked authorized destination package.';
