-- Finished-film production details, system verification history and immutable TVOD snapshots.
-- Additive Preview schema only. No existing rights, payments, entitlements or publication rows are changed.

alter table public.bridge_titles
  add column if not exists production_company text,
  add column if not exists production_start_date date,
  add column if not exists production_end_date date,
  add column if not exists production_locations jsonb not null default '[]'::jsonb,
  add column if not exists production_stage text not null default 'NOT_RECORDED'
    check (production_stage in ('NOT_RECORDED','PRE_PRODUCTION','PRINCIPAL_PHOTOGRAPHY','POST_PRODUCTION','COMPLETED','ON_HOLD')),
  add column if not exists production_notes text,
  add column if not exists production_crew jsonb not null default '[]'::jsonb,
  add constraint bridge_titles_production_dates_chk
    check (production_end_date is null or production_start_date is null or production_end_date >= production_start_date);

create table if not exists public.bridge_system_verification_runs (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('SCHEDULED','MANUAL')),
  status text not null check (status in ('PASS','FAIL','NOT_VERIFIED')),
  checked_at timestamptz not null default now(),
  next_check_at timestamptz not null,
  checks jsonb not null default '[]'::jsonb,
  error_summary text,
  created_at timestamptz not null default now()
);
create index if not exists bridge_system_verification_runs_checked_idx
  on public.bridge_system_verification_runs(checked_at desc);
alter table public.bridge_system_verification_runs enable row level security;
revoke all privileges on table public.bridge_system_verification_runs from public, anon, authenticated;
grant all privileges on table public.bridge_system_verification_runs to postgres, service_role;

create table if not exists public.bridge_tvod_reconciliation_snapshots (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  period_start timestamptz not null,
  period_end timestamptz not null,
  source_hash char(64) not null check (source_hash ~ '^[a-f0-9]{64}$'),
  status text not null default 'UNVERIFIED' check (status in ('UNVERIFIED','RECONCILED')),
  snapshot jsonb not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  check (period_end > period_start),
  unique (title_id, period_start, period_end, source_hash)
);
create index if not exists bridge_tvod_reconciliation_title_period_idx
  on public.bridge_tvod_reconciliation_snapshots(title_id, period_start desc, created_at desc);
alter table public.bridge_tvod_reconciliation_snapshots enable row level security;
revoke all privileges on table public.bridge_tvod_reconciliation_snapshots from public, anon, authenticated;
revoke update, delete, truncate on table public.bridge_tvod_reconciliation_snapshots from service_role;
grant select, insert on table public.bridge_tvod_reconciliation_snapshots to service_role;
grant all privileges on table public.bridge_tvod_reconciliation_snapshots to postgres;

create or replace function public.bridge_prevent_tvod_snapshot_mutation()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception 'TVOD reconciliation snapshots are immutable';
end;
$function$;
drop trigger if exists bridge_tvod_snapshot_immutable on public.bridge_tvod_reconciliation_snapshots;
create trigger bridge_tvod_snapshot_immutable
before update or delete on public.bridge_tvod_reconciliation_snapshots
for each row execute function public.bridge_prevent_tvod_snapshot_mutation();
