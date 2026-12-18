-- Safe, title-scoped Realtime invalidation.
-- Do not publish source tables containing rights, legal notes, asset keys or financial data.
create table if not exists public.bridge_title_realtime_state (
  title_id text primary key,
  version bigint not null default 1,
  updated_at timestamptz not null default clock_timestamp()
);

comment on table public.bridge_title_realtime_state is
  'Opaque title-scoped invalidation state. Contains no title metadata, evidence, asset keys, rights terms or financial values.';

alter table public.bridge_title_realtime_state enable row level security;
alter table public.bridge_title_realtime_state force row level security;

drop policy if exists bridge_title_realtime_state_authorized_read
  on public.bridge_title_realtime_state;
create policy bridge_title_realtime_state_authorized_read
  on public.bridge_title_realtime_state
  for select to authenticated
  using (
    bridge_private.can_read_title(title_id)
    or private.bridge_has_verified_title_claim(title_id)
    or private.bridge_has_title_operational_access(title_id)
  );

revoke all on table public.bridge_title_realtime_state from public, anon, authenticated;
grant select on table public.bridge_title_realtime_state to authenticated;

create or replace function bridge_private.emit_title_realtime_state()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, bridge_private
as $$
declare
  v_title_id text;
begin
  if TG_OP = 'DELETE' then
    v_title_id := to_jsonb(OLD) ->> TG_ARGV[0];
  else
    v_title_id := to_jsonb(NEW) ->> TG_ARGV[0];
  end if;

  if v_title_id is not null and btrim(v_title_id) <> '' then
    insert into public.bridge_title_realtime_state (title_id, version, updated_at)
    values (v_title_id, 1, clock_timestamp())
    on conflict (title_id) do update
      set version = public.bridge_title_realtime_state.version + 1,
          updated_at = clock_timestamp();
  end if;

  if TG_OP = 'DELETE' then
    return OLD;
  end if;
  return NEW;
end;
$$;

revoke all on function bridge_private.emit_title_realtime_state() from public, anon, authenticated;

-- Attach only to title-scoped operational sources. Private row payloads never
-- enter Realtime; triggers emit only the canonical title ID into the safe table.
do $$
declare
  item record;
begin
  for item in
    select * from (values
      ('bridge_titles', 'id'),
      ('bridge_assets', 'title_id'),
      ('bridge_asset_versions', 'title_id'),
      ('bridge_title_events', 'title_id'),
      ('bridge_qc_cases', 'title_id'),
      ('bridge_legal_cases', 'title_id'),
      ('bridge_rights_grants', 'title_id'),
      ('bridge_rights_evidence', 'title_id'),
      ('bridge_legal_evidence_documents', 'title_id'),
      ('bridge_legal_evidence_events', 'title_id'),
      ('bridge_legal_evidence_reviews', 'title_id'),
      ('bridge_legal_review_events', 'title_id'),
      ('bridge_title_licenses', 'title_id'),
      ('bridge_title_license_acceptances', 'title_id'),
      ('bridge_title_license_destinations', 'title_id'),
      ('bridge_title_gate_certifications', 'title_id'),
      ('bridge_loop_publications', 'bridge_title_id'),
      ('bridge_destination_packages', 'title_id'),
      ('bridge_delivery_jobs', 'title_id'),
      ('bridge_title_owner_submissions', 'title_id'),
      ('bridge_owner_submission_events', 'title_id'),
      ('bridge_title_evidence_requirements', 'title_id'),
      ('bridge_title_evidence_events', 'title_id'),
      ('bridge_title_owner_transfer_requests', 'title_id'),
      ('bridge_title_owner_transfer_events', 'title_id'),
      ('bridge_title_relationships', 'title_id'),
      ('bridge_title_relationship_events', 'title_id'),
      ('bridge_title_controls', 'title_id'),
      ('bridge_title_control_events', 'title_id'),
      ('bridge_title_operational_assignments', 'title_id'),
      ('bridge_conditional_submissions', 'title_id'),
      ('bridge_title_submission_intake', 'title_id'),
      ('bridge_story_concept_submissions', 'title_id'),
      ('bridge_story_concept_review_events', 'title_id'),
      ('bridge_story_concept_readiness_reviews', 'title_id'),
      ('bridge_distribution_interest_requests', 'title_id'),
      ('bridge_distribution_interest_events', 'title_id'),
      ('bridge_business_interest_events', 'title_id'),
      ('bridge_sublicense_authorizations', 'title_id'),
      ('bridge_production_assets', 'title_id'),
      ('bridge_production_schedule_events', 'title_id'),
      ('bridge_production_shoots', 'title_id'),
      ('bridge_studio_schedule_events', 'title_id'),
      ('bridge_studio_call_sheets', 'title_id'),
      ('bridge_studio_crew_assignments', 'title_id'),
      ('bridge_studio_production_milestones', 'title_id'),
      ('bridge_title_owner_interests', 'title_id'),
      ('bridge_verified_title_owners', 'title_id'),
      ('loop_titles', 'bridge_title_id')
    ) as sources(table_name, column_name)
  loop
    if to_regclass(format('public.%I', item.table_name)) is not null
      and exists (
        select 1
        from information_schema.columns c
        where c.table_schema = 'public'
          and c.table_name = item.table_name
          and c.column_name = item.column_name
      )
    then
      execute format(
        'drop trigger if exists bridge_title_realtime_state_changed on public.%I',
        item.table_name
      );
      execute format(
        'create trigger bridge_title_realtime_state_changed
         after insert or update or delete on public.%I
         for each row execute function bridge_private.emit_title_realtime_state(%L)',
        item.table_name,
        item.column_name
      );
    end if;
  end loop;
end;
$$;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'bridge_title_realtime_state'
    )
  then
    alter publication supabase_realtime
      add table public.bridge_title_realtime_state;
  end if;
end;
$$;
