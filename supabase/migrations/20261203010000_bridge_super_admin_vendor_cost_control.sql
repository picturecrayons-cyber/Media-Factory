-- Bridge Super Admin third-party vendor cost control.
-- Additive, server-only schema. No vendor billing API is called by this migration.
create table if not exists public.bridge_vendor_services (
  service_code text primary key,
  vendor_name text not null,
  category text not null check (category in ('CLOUD_STORAGE','APP_HOSTING','DATABASE','SOURCE_CONTROL','EMAIL','PAYMENTS','API','OTHER')),
  status text not null default 'ACTIVE' check (status in ('ACTIVE','PAUSED','RETIRED')),
  billing_mode text not null default 'MANUAL' check (billing_mode in ('MANUAL','INVOICE_IMPORT')),
  account_reference text,
  billing_currency text not null default 'INR' check (billing_currency ~ '^[A-Z]{3}$'),
  notes text not null default '',
  created_by text not null,
  updated_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.bridge_vendor_budgets (
  id uuid primary key default gen_random_uuid(),
  service_code text references public.bridge_vendor_services(service_code),
  period_month date not null check (extract(day from period_month)=1),
  currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  budget_limit_minor bigint not null check (budget_limit_minor >= 0),
  reason text not null,
  configured_by text not null,
  created_at timestamptz not null default now()
);
create unique index if not exists bridge_vendor_budgets_global_month_uq
  on public.bridge_vendor_budgets(period_month,currency) where service_code is null;
create unique index if not exists bridge_vendor_budgets_service_month_uq
  on public.bridge_vendor_budgets(service_code,period_month,currency) where service_code is not null;

create table if not exists public.bridge_vendor_expenses (
  id uuid primary key default gen_random_uuid(),
  service_code text not null references public.bridge_vendor_services(service_code),
  expense_type text not null check (expense_type in ('SUBSCRIPTION','USAGE','STORAGE','BANDWIDTH','TRANSACTION_FEE','TAX','RENEWAL','UPGRADE','OTHER')),
  period_start date not null,
  period_end date not null,
  currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  subtotal_minor bigint not null check (subtotal_minor >= 0),
  tax_minor bigint not null default 0 check (tax_minor >= 0),
  total_minor bigint generated always as (subtotal_minor + tax_minor) stored,
  vendor_invoice_reference text,
  evidence_reference text,
  description text not null,
  status text not null default 'PENDING_APPROVAL' check (status in ('PENDING_APPROVAL','APPROVED','REJECTED','PAID','VOID')),
  requested_by text not null,
  decided_by text,
  decision_reason text,
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  paid_at timestamptz,
  idempotency_key text unique,
  check (period_end >= period_start),
  check ((status in ('PENDING_APPROVAL','VOID') and decided_at is null) or (status in ('APPROVED','REJECTED','PAID') and decided_at is not null)),
  check ((status='PAID' and paid_at is not null) or (status<>'PAID' and paid_at is null))
);
create index if not exists bridge_vendor_expenses_service_period_idx
  on public.bridge_vendor_expenses(service_code,period_start desc);
create index if not exists bridge_vendor_expenses_status_idx
  on public.bridge_vendor_expenses(status,requested_at desc);

create table if not exists public.bridge_vendor_expense_events (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid not null references public.bridge_vendor_expenses(id),
  event_type text not null check (event_type in ('SUBMITTED','APPROVED','REJECTED','MARKED_PAID','VOIDED')),
  actor_user_id text not null,
  reason text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists bridge_vendor_expense_events_expense_idx
  on public.bridge_vendor_expense_events(expense_id,created_at);

create table if not exists public.bridge_vendor_usage_snapshots (
  id uuid primary key default gen_random_uuid(),
  service_code text not null references public.bridge_vendor_services(service_code),
  metric_code text not null,
  metric_value numeric(24,6) not null check (metric_value >= 0),
  unit text not null,
  observed_at timestamptz not null,
  source text not null check (source in ('MANUAL','VENDOR_INVOICE','VENDOR_API')),
  source_reference text,
  evidence jsonb not null default '{}'::jsonb,
  recorded_by text not null,
  created_at timestamptz not null default now(),
  unique(service_code,metric_code,observed_at,source)
);

-- Seed the service directory only; no assumed plan, price, usage, or invoice values.
insert into public.bridge_vendor_services(service_code,vendor_name,category,billing_mode,notes,created_by,updated_by)
values
 ('OCI','Oracle Cloud Infrastructure','CLOUD_STORAGE','MANUAL','Primary and Recovery storage; costs remain unverified until invoice evidence is entered.','system','system'),
 ('VERCEL','Vercel','APP_HOSTING','MANUAL','Hosting and deployment platform; no plan or charge is assumed.','system','system'),
 ('SUPABASE','Supabase','DATABASE','MANUAL','Database and authentication provider; no plan or charge is assumed.','system','system'),
 ('GITHUB','GitHub','SOURCE_CONTROL','MANUAL','Repository and Actions usage; no plan or charge is assumed.','system','system'),
 ('HOSTINGER','Hostinger','EMAIL','MANUAL','Domain and mailbox services; no plan or charge is assumed.','system','system'),
 ('RAZORPAY','Razorpay','PAYMENTS','MANUAL','Payment processing fees only when supported by settlement/invoice evidence.','system','system'),
 ('OTHER_API','Other API providers','API','MANUAL','Add a separate service_code for each provider before recording costs.','system','system')
on conflict(service_code) do nothing;

alter table public.bridge_vendor_services enable row level security;
alter table public.bridge_vendor_budgets enable row level security;
alter table public.bridge_vendor_expenses enable row level security;
alter table public.bridge_vendor_expense_events enable row level security;
alter table public.bridge_vendor_usage_snapshots enable row level security;
alter table public.bridge_vendor_services force row level security;
alter table public.bridge_vendor_budgets force row level security;
alter table public.bridge_vendor_expenses force row level security;
alter table public.bridge_vendor_expense_events force row level security;
alter table public.bridge_vendor_usage_snapshots force row level security;

drop policy if exists bridge_vendor_services_deny_browser on public.bridge_vendor_services;
create policy bridge_vendor_services_deny_browser on public.bridge_vendor_services for all to anon, authenticated using (false) with check (false);
drop policy if exists bridge_vendor_budgets_deny_browser on public.bridge_vendor_budgets;
create policy bridge_vendor_budgets_deny_browser on public.bridge_vendor_budgets for all to anon, authenticated using (false) with check (false);
drop policy if exists bridge_vendor_expenses_deny_browser on public.bridge_vendor_expenses;
create policy bridge_vendor_expenses_deny_browser on public.bridge_vendor_expenses for all to anon, authenticated using (false) with check (false);
drop policy if exists bridge_vendor_expense_events_deny_browser on public.bridge_vendor_expense_events;
create policy bridge_vendor_expense_events_deny_browser on public.bridge_vendor_expense_events for all to anon, authenticated using (false) with check (false);
drop policy if exists bridge_vendor_usage_snapshots_deny_browser on public.bridge_vendor_usage_snapshots;
create policy bridge_vendor_usage_snapshots_deny_browser on public.bridge_vendor_usage_snapshots for all to anon, authenticated using (false) with check (false);

revoke all on public.bridge_vendor_services,public.bridge_vendor_budgets,public.bridge_vendor_expenses,public.bridge_vendor_expense_events,public.bridge_vendor_usage_snapshots from public,anon,authenticated;
grant select,insert,update on public.bridge_vendor_services to service_role;
grant select,insert,update on public.bridge_vendor_budgets to service_role;
grant select,insert,update on public.bridge_vendor_expenses to service_role;
grant select,insert on public.bridge_vendor_expense_events to service_role;
grant select,insert on public.bridge_vendor_usage_snapshots to service_role;

create or replace function public.bridge_vendor_expense_event_immutable()
returns trigger language plpgsql set search_path=pg_catalog,public as $$
begin
  raise exception 'vendor expense events are append-only';
end;
$$;
drop trigger if exists bridge_vendor_expense_events_immutable on public.bridge_vendor_expense_events;
create trigger bridge_vendor_expense_events_immutable
before update or delete on public.bridge_vendor_expense_events
for each row execute function public.bridge_vendor_expense_event_immutable();

create or replace function public.bridge_vendor_expense_amount_lock()
returns trigger language plpgsql set search_path=pg_catalog,public as $$
begin
  if old.status in ('APPROVED','PAID') and
     (new.service_code,new.expense_type,new.period_start,new.period_end,new.currency,new.subtotal_minor,new.tax_minor)
     is distinct from
     (old.service_code,old.expense_type,old.period_start,old.period_end,old.currency,old.subtotal_minor,old.tax_minor) then
    raise exception 'approved vendor expense financial fields are immutable';
  end if;
  return new;
end;
$$;
drop trigger if exists bridge_vendor_expense_amount_lock on public.bridge_vendor_expenses;
create trigger bridge_vendor_expense_amount_lock
before update on public.bridge_vendor_expenses
for each row execute function public.bridge_vendor_expense_amount_lock();

revoke all on function public.bridge_vendor_expense_event_immutable() from public,anon,authenticated;
revoke all on function public.bridge_vendor_expense_amount_lock() from public,anon,authenticated;
