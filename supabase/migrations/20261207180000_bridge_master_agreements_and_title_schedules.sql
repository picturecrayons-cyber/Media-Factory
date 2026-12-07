-- Reusable executed Master Agreements with title-specific schedules.
-- These records do not grant rights by themselves. Each schedule is independently
-- tied to one title, rights holder, scope, term and commercial split.
create table if not exists public.bridge_master_agreements (
  id uuid primary key default gen_random_uuid(),
  owner_user_id text not null,
  owner_organization_id text,
  agreement_reference text not null,
  agreement_version text not null,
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
  check (length(trim(agreement_reference)) >= 4),
  check (length(trim(agreement_version)) >= 1),
  check (expires_at is null or expires_at > effective_at),
  check ((legal_reviewed_by is null) = (legal_reviewed_at is null))
);
create unique index if not exists bridge_master_agreements_owner_ref_version_idx
  on public.bridge_master_agreements(owner_user_id, agreement_reference, agreement_version);
create index if not exists bridge_master_agreements_org_status_idx
  on public.bridge_master_agreements(owner_organization_id, status, effective_at);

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
  rights_scope jsonb not null,
  territories jsonb not null,
  languages jsonb not null,
  media jsonb not null,
  exclusivity text not null check (exclusivity in ('EXCLUSIVE','NON_EXCLUSIVE')),
  rights_holder_share_percent numeric(5,2) not null check (rights_holder_share_percent > 0 and rights_holder_share_percent < 100),
  loop_share_percent numeric(5,2) not null check (loop_share_percent > 0 and loop_share_percent < 100),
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
  check (rights_holder_share_percent + loop_share_percent = 100),
  check (expires_at > effective_at),
  check (jsonb_typeof(rights_scope) = 'array' and jsonb_array_length(rights_scope) > 0),
  check (jsonb_typeof(territories) = 'array' and jsonb_array_length(territories) > 0),
  check (jsonb_typeof(languages) = 'array' and jsonb_array_length(languages) > 0),
  check (jsonb_typeof(media) = 'array' and jsonb_array_length(media) > 0),
  check ((owner_accepted_by is null) = (owner_accepted_at is null)),
  check ((legal_reviewed_by is null) = (legal_reviewed_at is null))
);
create unique index if not exists bridge_master_agreement_schedules_ref_version_idx
  on public.bridge_master_agreement_schedules(master_agreement_id, title_id, schedule_reference, schedule_version);
create index if not exists bridge_master_agreement_schedules_title_status_idx
  on public.bridge_master_agreement_schedules(title_id, status, effective_at);
create unique index if not exists bridge_master_agreement_schedules_one_open_per_title_idx
  on public.bridge_master_agreement_schedules(title_id)
  where status in ('PENDING_OWNER_ACCEPTANCE','OWNER_ACCEPTED','LEGAL_APPROVED','ACTIVE');

alter table public.bridge_title_licenses
  add column if not exists master_agreement_id uuid references public.bridge_master_agreements(id) on delete restrict,
  add column if not exists agreement_schedule_id uuid references public.bridge_master_agreement_schedules(id) on delete restrict;

create index if not exists bridge_title_licenses_master_agreement_idx
  on public.bridge_title_licenses(master_agreement_id, agreement_schedule_id);

alter table public.bridge_master_agreements enable row level security;
alter table public.bridge_master_agreement_schedules enable row level security;
revoke all privileges on table public.bridge_master_agreements from public, anon, authenticated;
revoke all privileges on table public.bridge_master_agreement_schedules from public, anon, authenticated;
grant all privileges on table public.bridge_master_agreements to postgres, service_role;
grant all privileges on table public.bridge_master_agreement_schedules to postgres, service_role;
