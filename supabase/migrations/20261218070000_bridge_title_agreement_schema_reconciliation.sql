-- Additive schema reconciliation for the title-specific Bridge -> Loop licence workflow.
-- Reuses objects already present in Testing and creates only the missing Production schema.
-- No existing title, agreement, rights, payment, publication or audit rows are rewritten/deleted.

create table if not exists public.bridge_master_agreements (
  id uuid primary key default gen_random_uuid(),
  owner_user_id text not null,
  owner_organization_id text,
  agreement_reference text not null check (length(trim(agreement_reference)) >= 4),
  agreement_version text not null check (length(trim(agreement_version)) >= 1),
  executed_document_id text not null,
  executed_document_reference text not null,
  signed_at timestamptz not null,
  effective_at timestamptz not null,
  expires_at timestamptz,
  status text not null default 'PENDING_LEGAL_REVIEW'
    check (status in ('PENDING_LEGAL_REVIEW','EXECUTED','EXPIRED','REVOKED','REJECTED')),
  created_by text not null,
  legal_reviewed_by text,
  legal_reviewed_at timestamptz,
  legal_review_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (expires_at is null or expires_at > effective_at),
  check ((legal_reviewed_by is null) = (legal_reviewed_at is null))
);

create table if not exists public.bridge_master_agreement_schedules (
  id uuid primary key default gen_random_uuid(),
  master_agreement_id uuid not null references public.bridge_master_agreements(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  owner_user_id text not null,
  owner_organization_id text,
  schedule_reference text not null,
  schedule_version text not null,
  executed_document_id text not null,
  executed_document_reference text not null,
  rights_scope jsonb not null check (jsonb_typeof(rights_scope) = 'array' and jsonb_array_length(rights_scope) > 0),
  territories jsonb not null check (jsonb_typeof(territories) = 'array' and jsonb_array_length(territories) > 0),
  languages jsonb not null check (jsonb_typeof(languages) = 'array' and jsonb_array_length(languages) > 0),
  media jsonb not null check (jsonb_typeof(media) = 'array' and jsonb_array_length(media) > 0),
  exclusivity text not null check (exclusivity in ('EXCLUSIVE','NON_EXCLUSIVE')),
  rights_holder_share_percent numeric not null check (rights_holder_share_percent > 0 and rights_holder_share_percent < 100),
  loop_share_percent numeric not null check (loop_share_percent > 0 and loop_share_percent < 100),
  effective_at timestamptz not null,
  expires_at timestamptz not null,
  status text not null default 'PENDING_OWNER_ACCEPTANCE'
    check (status in ('PENDING_OWNER_ACCEPTANCE','OWNER_ACCEPTED','LEGAL_APPROVED','ACTIVE','EXPIRED','REVOKED','REJECTED')),
  owner_accepted_by text,
  owner_accepted_at timestamptz,
  legal_reviewed_by text,
  legal_reviewed_at timestamptz,
  legal_review_note text,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  ownership_evidence_document_id text not null,
  check (rights_holder_share_percent + loop_share_percent = 100),
  check (expires_at > effective_at),
  check ((owner_accepted_by is null) = (owner_accepted_at is null)),
  check ((legal_reviewed_by is null) = (legal_reviewed_at is null))
);

create unique index if not exists bridge_master_agreements_owner_ref_version_idx
  on public.bridge_master_agreements(owner_user_id, agreement_reference, agreement_version);
create index if not exists bridge_master_agreements_org_status_idx
  on public.bridge_master_agreements(owner_organization_id, status, effective_at);
create unique index if not exists bridge_master_agreement_schedules_ref_version_idx
  on public.bridge_master_agreement_schedules(master_agreement_id, title_id, schedule_reference, schedule_version);
create index if not exists bridge_master_agreement_schedules_title_status_idx
  on public.bridge_master_agreement_schedules(title_id, status, effective_at);
create index if not exists bridge_master_agreement_schedules_ownership_evidence_idx
  on public.bridge_master_agreement_schedules(ownership_evidence_document_id);
create unique index if not exists bridge_master_agreement_schedules_one_open_per_title_idx
  on public.bridge_master_agreement_schedules(title_id)
  where status in ('PENDING_OWNER_ACCEPTANCE','OWNER_ACCEPTED','LEGAL_APPROVED','ACTIVE');

alter table public.bridge_title_licenses
  add column if not exists master_agreement_id uuid,
  add column if not exists agreement_schedule_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname='bridge_title_licenses_master_agreement_id_fkey') then
    alter table public.bridge_title_licenses
      add constraint bridge_title_licenses_master_agreement_id_fkey
      foreign key (master_agreement_id) references public.bridge_master_agreements(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname='bridge_title_licenses_agreement_schedule_id_fkey') then
    alter table public.bridge_title_licenses
      add constraint bridge_title_licenses_agreement_schedule_id_fkey
      foreign key (agreement_schedule_id) references public.bridge_master_agreement_schedules(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname='bridge_title_licenses_require_agreement_schedule') then
    alter table public.bridge_title_licenses
      add constraint bridge_title_licenses_require_agreement_schedule
      check (master_agreement_id is not null and agreement_schedule_id is not null) not valid;
  end if;
end;
$$;

create table if not exists public.bridge_title_license_acceptances (
  id uuid primary key default gen_random_uuid(),
  license_id uuid not null unique references public.bridge_title_licenses(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  owner_user_id text not null,
  agreement_version text not null,
  agreement_sha256 text not null check (agreement_sha256 ~ '^[0-9a-f]{64}$'),
  agreement_snapshot jsonb not null,
  authority_confirmed boolean not null check (authority_confirmed),
  agreement_accepted boolean not null check (agreement_accepted),
  accepted_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists bridge_title_license_acceptances_title_idx
  on public.bridge_title_license_acceptances(title_id, accepted_at desc);

create schema if not exists private;
create or replace function private.bridge_reject_title_license_acceptance_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  raise exception 'Title licence acceptance evidence is immutable';
end;
$$;

revoke all on function private.bridge_reject_title_license_acceptance_mutation() from public, anon, authenticated;
drop trigger if exists bridge_title_license_acceptances_immutable_rows on public.bridge_title_license_acceptances;
create trigger bridge_title_license_acceptances_immutable_rows
before update or delete on public.bridge_title_license_acceptances
for each row execute function private.bridge_reject_title_license_acceptance_mutation();
drop trigger if exists bridge_title_license_acceptances_immutable_truncate on public.bridge_title_license_acceptances;
create trigger bridge_title_license_acceptances_immutable_truncate
before truncate on public.bridge_title_license_acceptances
for each statement execute function private.bridge_reject_title_license_acceptance_mutation();

alter table public.bridge_master_agreements enable row level security;
alter table public.bridge_master_agreement_schedules enable row level security;
alter table public.bridge_title_license_acceptances enable row level security;
revoke all privileges on table public.bridge_master_agreements from public, anon, authenticated;
revoke all privileges on table public.bridge_master_agreement_schedules from public, anon, authenticated;
revoke all privileges on table public.bridge_title_license_acceptances from public, anon, authenticated;
grant all privileges on table public.bridge_master_agreements to postgres, service_role;
grant all privileges on table public.bridge_master_agreement_schedules to postgres, service_role;
grant all privileges on table public.bridge_title_license_acceptances to postgres, service_role;

-- The opaque projection migration is applied before this reconciliation migration.
-- Add title-scoped invalidation for schedule and immutable acceptance changes.
do $$
begin
  if to_regprocedure('bridge_private.emit_title_realtime_state()') is not null then
    drop trigger if exists bridge_title_realtime_state_changed on public.bridge_master_agreement_schedules;
    create trigger bridge_title_realtime_state_changed
      after insert or update or delete on public.bridge_master_agreement_schedules
      for each row execute function bridge_private.emit_title_realtime_state('title_id');

    drop trigger if exists bridge_title_realtime_state_changed on public.bridge_title_license_acceptances;
    create trigger bridge_title_realtime_state_changed
      after insert or update or delete on public.bridge_title_license_acceptances
      for each row execute function bridge_private.emit_title_realtime_state('title_id');
  end if;
end;
$$;
