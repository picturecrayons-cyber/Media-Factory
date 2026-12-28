-- Candidate-only storage billing foundation. Never auto-applied to Production.
-- All financial and provisioning records are server-only; client roles receive no table grants.
create table if not exists public.bridge_storage_accounts (
  id uuid primary key default gen_random_uuid(),
  owner_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  organization_id uuid,
  account_type text not null check (account_type in ('independent_creator','studio')),
  status text not null default 'QUOTE_PENDING'
    check (status in ('QUOTE_PENDING','AWAITING_DEPOSIT','AWAITING_MANDATE','PROVISIONING','ACTIVE','PAST_DUE','SUSPENDED','CLOSING','CLOSED')),
  allocated_bytes bigint not null default 0 check (allocated_bytes >= 0),
  monthly_spend_limit_paise bigint not null default 0 check (monthly_spend_limit_paise >= 0),
  storage_rate_per_tib_month_paise bigint not null default 0 check (storage_rate_per_tib_month_paise >= 0),
  transfer_rate_per_gib_paise bigint not null default 0 check (transfer_rate_per_gib_paise >= 0),
  deposit_required_paise bigint not null default 0 check (deposit_required_paise >= 0),
  gst_rate_bps integer not null default 0 check (gst_rate_bps between 0 and 10000),
  retention_days integer not null default 30 check (retention_days between 0 and 3650),
  recovery_enabled boolean not null default false,
  razorpay_customer_id text,
  razorpay_token_id text,
  mandate_max_amount_paise bigint,
  mandate_authorized_at timestamptz,
  recurring_consent_at timestamptz,
  recurring_consent_version text,
  quote_accepted_at timestamptz,
  activated_at timestamptz,
  closing_requested_at timestamptz,
  closed_at timestamptz,
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  approved_by text references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((razorpay_token_id is null) = (mandate_authorized_at is null)),
  check (mandate_max_amount_paise is null or mandate_max_amount_paise > 0)
);
create unique index if not exists bridge_storage_accounts_creator_uidx
  on public.bridge_storage_accounts(owner_user_id) where account_type='independent_creator' and status <> 'CLOSED';
create unique index if not exists bridge_storage_accounts_studio_org_uidx
  on public.bridge_storage_accounts(organization_id) where account_type='studio' and organization_id is not null and status <> 'CLOSED';
create index if not exists bridge_storage_accounts_status_idx on public.bridge_storage_accounts(status, updated_at desc);

create table if not exists public.bridge_storage_deposit_ledger (
  id uuid primary key default gen_random_uuid(),
  storage_account_id uuid not null references public.bridge_storage_accounts(id) on delete restrict,
  entry_type text not null check (entry_type in ('DEPOSIT_RECEIVED','DEPOSIT_REFUND','DEPOSIT_ADJUSTMENT','DEPOSIT_HOLD','DEPOSIT_RELEASE')),
  amount_paise bigint not null check (amount_paise > 0),
  currency text not null default 'INR' check (currency='INR'),
  provider text not null default 'razorpay',
  provider_payment_id text,
  provider_refund_id text unique,
  idempotency_key text not null unique,
  note text,
  actor_user_id text references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now()
);
create index if not exists bridge_storage_deposit_account_idx on public.bridge_storage_deposit_ledger(storage_account_id, created_at);

create table if not exists public.bridge_storage_project_allocations (
  id uuid primary key default gen_random_uuid(),
  storage_account_id uuid not null references public.bridge_storage_accounts(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  allocated_bytes bigint not null check (allocated_bytes >= 0),
  status text not null default 'ACTIVE' check (status in ('ACTIVE','PAUSED','RELEASED')),
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(storage_account_id,title_id)
);
create index if not exists bridge_storage_project_title_idx on public.bridge_storage_project_allocations(title_id,status);

create table if not exists public.bridge_storage_transfer_events (
  id uuid primary key default gen_random_uuid(),
  storage_account_id uuid not null references public.bridge_storage_accounts(id) on delete restrict,
  title_id text references public.bridge_titles(id) on delete restrict,
  event_key text not null unique,
  transfer_type text not null check (transfer_type in ('UPLOAD','DOWNLOAD','RECOVERY_RESTORE','DELIVERY')),
  byte_count bigint not null check (byte_count >= 0),
  occurred_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb
);
create index if not exists bridge_storage_transfer_account_date_idx on public.bridge_storage_transfer_events(storage_account_id,occurred_at);

create table if not exists public.bridge_storage_usage_daily (
  id uuid primary key default gen_random_uuid(),
  storage_account_id uuid not null references public.bridge_storage_accounts(id) on delete restrict,
  usage_date date not null,
  stored_bytes bigint not null check (stored_bytes >= 0),
  transfer_bytes bigint not null default 0 check (transfer_bytes >= 0),
  object_count bigint not null default 0 check (object_count >= 0),
  source text not null default 'BRIDGE_METADATA',
  measured_at timestamptz not null default now(),
  unique(storage_account_id,usage_date)
);
create index if not exists bridge_storage_usage_date_idx on public.bridge_storage_usage_daily(usage_date,storage_account_id);

create table if not exists public.bridge_storage_invoices (
  id uuid primary key default gen_random_uuid(),
  storage_account_id uuid not null references public.bridge_storage_accounts(id) on delete restrict,
  invoice_number text not null unique,
  period_start date not null,
  period_end date not null,
  average_stored_bytes bigint not null default 0 check (average_stored_bytes >= 0),
  transfer_bytes bigint not null default 0 check (transfer_bytes >= 0),
  storage_charge_paise bigint not null default 0 check (storage_charge_paise >= 0),
  transfer_charge_paise bigint not null default 0 check (transfer_charge_paise >= 0),
  service_charge_paise bigint not null default 0 check (service_charge_paise >= 0),
  subtotal_paise bigint not null default 0 check (subtotal_paise >= 0),
  gst_paise bigint not null default 0 check (gst_paise >= 0),
  total_paise bigint not null default 0 check (total_paise >= 0),
  status text not null default 'DRAFT' check (status in ('DRAFT','ISSUED','PAYMENT_PENDING','PAID','PAST_DUE','DISPUTED','VOID')),
  due_at timestamptz,
  paid_at timestamptz,
  provider_order_id text unique,
  provider_payment_id text unique,
  payment_attempts integer not null default 0 check (payment_attempts >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (period_end >= period_start)
);
create index if not exists bridge_storage_invoice_account_period_idx on public.bridge_storage_invoices(storage_account_id,period_start desc);

create table if not exists public.bridge_storage_payment_attempts (
  id uuid primary key default gen_random_uuid(),
  storage_account_id uuid not null references public.bridge_storage_accounts(id) on delete restrict,
  invoice_id uuid references public.bridge_storage_invoices(id) on delete restrict,
  purpose text not null check (purpose in ('DEPOSIT','MANDATE_AUTH','USAGE_INVOICE')),
  idempotency_key text not null unique,
  provider_order_id text unique,
  provider_payment_id text unique,
  amount_paise bigint not null check (amount_paise > 0),
  currency text not null default 'INR' check (currency='INR'),
  status text not null default 'CREATED' check (status in ('CREATED','AUTHORIZED','CAPTURED','FAILED','REFUNDED','CANCELLED')),
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bridge_storage_payment_account_idx on public.bridge_storage_payment_attempts(storage_account_id,created_at desc);

create table if not exists public.bridge_storage_refund_requests (
  id uuid primary key default gen_random_uuid(),
  storage_account_id uuid not null references public.bridge_storage_accounts(id) on delete restrict,
  amount_paise bigint not null check (amount_paise > 0),
  status text not null default 'REQUESTED' check (status in ('REQUESTED','APPROVED','PROCESSING','REFUNDED','REJECTED')),
  provider_payment_id text not null,
  provider_refund_id text unique,
  requested_by text not null references public.bridge_profiles(user_id) on delete restrict,
  reviewed_by text references public.bridge_profiles(user_id) on delete restrict,
  settlement_checked_at timestamptz,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bridge_storage_refund_account_idx on public.bridge_storage_refund_requests(storage_account_id,status);

do $$
declare t text;
begin
  foreach t in array array[
    'bridge_storage_accounts','bridge_storage_deposit_ledger','bridge_storage_project_allocations',
    'bridge_storage_transfer_events','bridge_storage_usage_daily','bridge_storage_invoices',
    'bridge_storage_payment_attempts','bridge_storage_refund_requests'
  ] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('alter table public.%I force row level security',t);
    execute format('revoke all privileges on table public.%I from public, anon, authenticated',t);
    execute format('grant select, insert, update, delete on table public.%I to service_role',t);
  end loop;
end $$;

comment on table public.bridge_storage_deposit_ledger is
  'Immutable, server-only ledger for refundable storage deposits. Deposit funds are not storage revenue.';
comment on table public.bridge_storage_usage_daily is
  'Daily metering snapshots; monthly storage billing uses average daily byte usage, not end-of-month peak.';
comment on table public.bridge_storage_refund_requests is
  'Deposit refund requests require closed account and fully settled invoices/contractual obligations before processing.';
