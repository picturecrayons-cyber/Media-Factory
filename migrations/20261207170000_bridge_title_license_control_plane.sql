-- Bridge-controlled title licences and destination authorization.
-- Server-only tables; no existing title rights are granted by this migration.
create table if not exists public.bridge_title_licenses (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  rights_grant_id uuid not null references public.bridge_rights_grants(id) on delete restrict,
  owner_user_id text not null,
  status text not null default 'PENDING_OWNER_ACCEPTANCE'
    check (status in ('DRAFT','PENDING_OWNER_ACCEPTANCE','OWNER_ACCEPTED','APPROVED','AUTHORIZED','SUSPENDED','EXPIRED','REVOKED','REJECTED')),
  scope text not null default 'DIGITAL_DISTRIBUTION'
    check (scope = 'DIGITAL_DISTRIBUTION'),
  exclusivity text not null default 'NON_EXCLUSIVE'
    check (exclusivity = 'NON_EXCLUSIVE'),
  revenue_share_percent numeric(5,2) not null default 0
    check (revenue_share_percent = 0),
  term_years integer not null default 5
    check (term_years = 5),
  effective_at timestamptz,
  expires_at timestamptz,
  owner_accepted_at timestamptz,
  owner_accepted_by text,
  agreement_version text not null default 'digital-nonexclusive-5y-zero-share-v1',
  agreement_sha256 char(64),
  approved_at timestamptz,
  approved_by text,
  revoked_at timestamptz,
  revocation_reason text,
  created_at timestamptz not null default now(),
  created_by text not null,
  updated_at timestamptz not null default now(),
  check ((owner_accepted_at is null) = (owner_accepted_by is null)),
  check ((approved_at is null) = (approved_by is null)),
  check (expires_at is null or effective_at is null or expires_at > effective_at)
);
create index if not exists bridge_title_licenses_title_idx
  on public.bridge_title_licenses(title_id, created_at desc);
create unique index if not exists bridge_title_licenses_one_open_per_title
  on public.bridge_title_licenses(title_id)
  where status in ('PENDING_OWNER_ACCEPTANCE','OWNER_ACCEPTED','APPROVED','AUTHORIZED','SUSPENDED');

create table if not exists public.bridge_title_license_destinations (
  id uuid primary key default gen_random_uuid(),
  license_id uuid not null references public.bridge_title_licenses(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  destination text not null,
  status text not null default 'PENDING'
    check (status in ('PENDING','AUTHORIZED','SUSPENDED','EXPIRED','REVOKED','FAILED')),
  authorization_version integer not null default 1 check (authorization_version > 0),
  authorized_by text,
  authorized_at timestamptz,
  revoked_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (license_id, destination)
);
create index if not exists bridge_title_license_destinations_title_idx
  on public.bridge_title_license_destinations(title_id, destination, status);

alter table public.bridge_title_licenses enable row level security;
alter table public.bridge_title_license_destinations enable row level security;
revoke all privileges on table public.bridge_title_licenses from public, anon, authenticated;
revoke all privileges on table public.bridge_title_license_destinations from public, anon, authenticated;