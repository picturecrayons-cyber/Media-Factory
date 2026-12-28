-- Customer-owned Bridge workspace storage foundation.
-- Deliberately separate from bridge_assets/title ingest and DIT storage.
-- No plans are seeded or activated; no customer capacity is granted here.

create table if not exists public.bridge_storage_plans (
  id uuid primary key default gen_random_uuid(),
  plan_code text not null,
  version integer not null check (version > 0),
  account_type text not null check (account_type in ('independent_creator','studio')),
  display_name text not null,
  included_bytes bigint not null check (included_bytes > 0),
  billing_period text not null check (billing_period in ('MONTH','YEAR','ONE_TIME')),
  currency char(3) not null default 'INR',
  price_paise bigint check (price_paise is null or price_paise >= 0),
  status text not null default 'DRAFT' check (status in ('DRAFT','INACTIVE','ACTIVE','RETIRED')),
  effective_from timestamptz,
  effective_to timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (plan_code, version),
  check (effective_to is null or effective_from is null or effective_to > effective_from)
);

create table if not exists public.bridge_storage_entitlements (
  id uuid primary key default gen_random_uuid(),
  owner_type text not null check (owner_type in ('CREATOR','STUDIO')),
  owner_user_id text references public.bridge_profiles(user_id) on delete restrict,
  organization_id uuid references public.bridge_organizations(id) on delete restrict,
  plan_id uuid not null references public.bridge_storage_plans(id) on delete restrict,
  allocated_bytes bigint not null check (allocated_bytes > 0),
  status text not null default 'PENDING_PAYMENT'
    check (status in ('PENDING_PAYMENT','ACTIVE','RENEWAL_DUE','EXPIRED','SUSPENDED','CANCELLED','REFUNDED','REVOKED')),
  starts_at timestamptz,
  ends_at timestamptz,
  source_service_order_id text,
  source_payment_id text,
  grant_idempotency_key text not null,
  granted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (owner_type = 'CREATOR' and owner_user_id is not null and organization_id is null)
    or
    (owner_type = 'STUDIO' and owner_user_id is null and organization_id is not null)
  ),
  check (ends_at is null or starts_at is null or ends_at > starts_at),
  unique (grant_idempotency_key),
  unique (id, owner_type, owner_user_id),
  unique (id, owner_type, organization_id)
);

create unique index if not exists bridge_storage_entitlements_one_active_creator
  on public.bridge_storage_entitlements(owner_user_id)
  where owner_type = 'CREATOR' and status = 'ACTIVE';

create unique index if not exists bridge_storage_entitlements_one_active_studio
  on public.bridge_storage_entitlements(organization_id)
  where owner_type = 'STUDIO' and status = 'ACTIVE';

create index if not exists bridge_storage_entitlements_scope_status_idx
  on public.bridge_storage_entitlements(owner_type, owner_user_id, organization_id, status, ends_at);

create table if not exists public.bridge_storage_upload_reservations (
  id uuid primary key default gen_random_uuid(),
  entitlement_id uuid not null,
  owner_type text not null check (owner_type in ('CREATOR','STUDIO')),
  owner_user_id text references public.bridge_profiles(user_id) on delete restrict,
  organization_id uuid references public.bridge_organizations(id) on delete restrict,
  object_key text not null unique,
  bucket_name text,
  content_type text not null,
  requested_bytes bigint not null check (requested_bytes > 0),
  status text not null default 'RESERVED'
    check (status in ('RESERVED','VERIFIED','RELEASED','EXPIRED','QUARANTINED')),
  idempotency_key text not null,
  expires_at timestamptz not null,
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  check (
    (owner_type = 'CREATOR' and owner_user_id is not null and organization_id is null)
    or
    (owner_type = 'STUDIO' and owner_user_id is null and organization_id is not null)
  ),
  unique (owner_type, owner_user_id, organization_id, idempotency_key),
  foreign key (entitlement_id, owner_type, owner_user_id)
    references public.bridge_storage_entitlements(id, owner_type, owner_user_id)
    on delete restrict,
  foreign key (entitlement_id, owner_type, organization_id)
    references public.bridge_storage_entitlements(id, owner_type, organization_id)
    on delete restrict
);

create unique index if not exists bridge_storage_reservations_creator_idempotency_idx
  on public.bridge_storage_upload_reservations(owner_user_id, idempotency_key)
  where owner_type = 'CREATOR';

create unique index if not exists bridge_storage_reservations_studio_idempotency_idx
  on public.bridge_storage_upload_reservations(organization_id, idempotency_key)
  where owner_type = 'STUDIO';

create index if not exists bridge_storage_reservations_scope_live_idx
  on public.bridge_storage_upload_reservations(owner_type, owner_user_id, organization_id, status, expires_at);

create table if not exists public.bridge_storage_objects (
  id uuid primary key default gen_random_uuid(),
  entitlement_id uuid not null,
  reservation_id uuid unique references public.bridge_storage_upload_reservations(id) on delete restrict,
  owner_type text not null check (owner_type in ('CREATOR','STUDIO')),
  owner_user_id text references public.bridge_profiles(user_id) on delete restrict,
  organization_id uuid references public.bridge_organizations(id) on delete restrict,
  bucket_name text not null,
  object_key text not null unique,
  content_type text,
  byte_size bigint not null check (byte_size >= 0),
  etag text,
  status text not null default 'VERIFIED'
    check (status in ('VERIFIED','QUARANTINED','TOMBSTONED')),
  verified_at timestamptz,
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  tombstoned_at timestamptz,
  check (
    (owner_type = 'CREATOR' and owner_user_id is not null and organization_id is null)
    or
    (owner_type = 'STUDIO' and owner_user_id is null and organization_id is not null)
  ),
  check ((status = 'TOMBSTONED') = (tombstoned_at is not null)),
  foreign key (entitlement_id, owner_type, owner_user_id)
    references public.bridge_storage_entitlements(id, owner_type, owner_user_id)
    on delete restrict,
  foreign key (entitlement_id, owner_type, organization_id)
    references public.bridge_storage_entitlements(id, owner_type, organization_id)
    on delete restrict
);

create index if not exists bridge_storage_objects_scope_status_idx
  on public.bridge_storage_objects(owner_type, owner_user_id, organization_id, status);

create table if not exists public.bridge_storage_usage_events (
  id bigserial primary key,
  owner_type text not null check (owner_type in ('CREATOR','STUDIO')),
  owner_user_id text references public.bridge_profiles(user_id) on delete restrict,
  organization_id uuid references public.bridge_organizations(id) on delete restrict,
  entitlement_id uuid references public.bridge_storage_entitlements(id) on delete restrict,
  reservation_id uuid references public.bridge_storage_upload_reservations(id) on delete restrict,
  object_id uuid references public.bridge_storage_objects(id) on delete restrict,
  event_type text not null check (event_type in ('RESERVED','UPLOAD_VERIFIED','RESERVATION_RELEASED','RESERVATION_EXPIRED','QUARANTINED','TOMBSTONED','RECONCILIATION_ADJUSTMENT')),
  byte_delta bigint not null default 0,
  idempotency_key text not null unique,
  evidence jsonb not null default '{}'::jsonb,
  created_by text references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  check (
    (owner_type = 'CREATOR' and owner_user_id is not null and organization_id is null)
    or
    (owner_type = 'STUDIO' and owner_user_id is null and organization_id is not null)
  )
);

create index if not exists bridge_storage_usage_events_scope_created_idx
  on public.bridge_storage_usage_events(owner_type, owner_user_id, organization_id, created_at desc);

-- Server-only records: browser clients cannot read or mutate plans, grants,
-- reservations, object pointers, or usage ledgers directly.
alter table public.bridge_storage_plans enable row level security;
alter table public.bridge_storage_plans force row level security;
alter table public.bridge_storage_entitlements enable row level security;
alter table public.bridge_storage_entitlements force row level security;
alter table public.bridge_storage_upload_reservations enable row level security;
alter table public.bridge_storage_upload_reservations force row level security;
alter table public.bridge_storage_objects enable row level security;
alter table public.bridge_storage_objects force row level security;
alter table public.bridge_storage_usage_events enable row level security;
alter table public.bridge_storage_usage_events force row level security;

revoke all privileges on table public.bridge_storage_plans from public, anon, authenticated;
revoke all privileges on table public.bridge_storage_entitlements from public, anon, authenticated;
revoke all privileges on table public.bridge_storage_upload_reservations from public, anon, authenticated;
revoke all privileges on table public.bridge_storage_objects from public, anon, authenticated;
revoke all privileges on table public.bridge_storage_usage_events from public, anon, authenticated;

grant select, insert, update on public.bridge_storage_plans to service_role;
grant select, insert, update on public.bridge_storage_entitlements to service_role;
grant select, insert, update on public.bridge_storage_upload_reservations to service_role;
grant select, insert, update on public.bridge_storage_objects to service_role;
grant select, insert on public.bridge_storage_usage_events to service_role;
grant usage, select on sequence public.bridge_storage_usage_events_id_seq to service_role;

comment on table public.bridge_storage_plans is
  'Customer-facing workspace storage plan catalogue. No sample plans are seeded or activated.';
comment on table public.bridge_storage_entitlements is
  'Customer workspace storage capacity grants; only server-verified paid commerce may activate an entitlement.';
comment on table public.bridge_storage_objects is
  'Customer-owned workspace objects only; title ingest assets remain in bridge_assets.';
comment on table public.bridge_storage_usage_events is
  'Append-only audit ledger for customer workspace storage quota changes.';
