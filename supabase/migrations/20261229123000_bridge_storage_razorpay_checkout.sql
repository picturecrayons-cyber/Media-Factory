-- Razorpay checkout and paid entitlement grant for customer workspace storage.
-- No plan prices are seeded and no plans are activated by this migration.

alter table public.bridge_storage_plans
  add column if not exists economics_verified_at timestamptz,
  add column if not exists economics_snapshot jsonb not null default '{}'::jsonb;

alter table public.bridge_storage_plans
  drop constraint if exists bridge_storage_plans_active_economics_check;
alter table public.bridge_storage_plans
  add constraint bridge_storage_plans_active_economics_check
  check (
    status <> 'ACTIVE'
    or (
      price_paise is not null
      and price_paise > 0
      and economics_verified_at is not null
      and economics_snapshot->>'minimumMarginGatePassed' = 'true'
      and economics_snapshot->>'stressCaseVerified' = 'true'
      and coalesce((economics_snapshot->>'contributionMarginPaise')::bigint, 0) > 0
    )
  );

create table if not exists public.bridge_storage_purchase_orders (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.bridge_storage_plans(id) on delete restrict,
  plan_code text not null,
  plan_version integer not null check (plan_version > 0),
  included_bytes bigint not null check (included_bytes > 0),
  billing_period text not null check (billing_period in ('MONTH','YEAR','ONE_TIME')),
  owner_type text not null check (owner_type in ('CREATOR','STUDIO')),
  owner_user_id text references public.bridge_profiles(user_id) on delete restrict,
  organization_id uuid references public.bridge_organizations(id) on delete restrict,
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  amount_paise bigint not null check (amount_paise > 0),
  currency char(3) not null default 'INR' check (currency = 'INR'),
  idempotency_key text not null,
  provider_order_id text unique,
  payment_id text unique references public.bridge_payments(id) on delete restrict,
  provider_payment_id text unique,
  status text not null default 'CREATING'
    check (status in ('CREATING','PAYMENT_PENDING','PAID','REFUNDED','CANCELLED','FAILED','EXPIRED')),
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  paid_at timestamptz,
  check (
    (owner_type = 'CREATOR' and owner_user_id is not null and organization_id is null)
    or
    (owner_type = 'STUDIO' and owner_user_id is null and organization_id is not null)
  ),
  check (ends_at is null or starts_at is null or ends_at > starts_at),
  unique (id, owner_type, owner_user_id),
  unique (id, owner_type, organization_id)
);

create unique index if not exists bridge_storage_purchase_creator_idempotency_idx
  on public.bridge_storage_purchase_orders(owner_user_id, idempotency_key)
  where owner_type = 'CREATOR';
create unique index if not exists bridge_storage_purchase_studio_idempotency_idx
  on public.bridge_storage_purchase_orders(organization_id, idempotency_key)
  where owner_type = 'STUDIO';
create index if not exists bridge_storage_purchase_status_created_idx
  on public.bridge_storage_purchase_orders(status, created_at desc);

alter table public.bridge_storage_purchase_orders enable row level security;
alter table public.bridge_storage_purchase_orders force row level security;
revoke all privileges on table public.bridge_storage_purchase_orders from public, anon, authenticated;
grant select, insert, update on public.bridge_storage_purchase_orders to service_role;

comment on table public.bridge_storage_purchase_orders is
  'Storage-specific Razorpay checkout mapping; only verified captured payment may grant capacity.';
