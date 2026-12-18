-- Immutable evidence for an authenticated title owner's acceptance of the exact agreement snapshot.
-- This migration changes no existing title status, rights grant, payment, or publication record.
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

alter table public.bridge_title_license_acceptances enable row level security;
revoke all privileges on table public.bridge_title_license_acceptances from public, anon, authenticated;
grant all privileges on table public.bridge_title_license_acceptances to postgres, service_role;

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

create trigger bridge_title_license_acceptances_immutable_truncate
before truncate on public.bridge_title_license_acceptances
for each statement execute function private.bridge_reject_title_license_acceptance_mutation();
