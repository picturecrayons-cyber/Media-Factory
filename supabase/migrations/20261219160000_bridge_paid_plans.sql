-- Super Admin manual paid-plan marking (offline payment recorded by founder;
-- no fake Razorpay payment is created). Server runtime only.
create table if not exists public.bridge_paid_plans (
  user_id text primary key references public.bridge_profiles(user_id) on delete cascade,
  plan_name text not null default 'Bridge paid plan',
  amount_paise bigint not null check (amount_paise >= 0),
  gst_paise bigint not null default 0 check (gst_paise >= 0),
  paid_on date not null default current_date,
  note text,
  marked_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bridge_paid_plans_paid_on_idx on public.bridge_paid_plans (paid_on desc);
alter table public.bridge_paid_plans enable row level security;
revoke all on public.bridge_paid_plans from public, anon, authenticated;
grant select, insert, update, delete on public.bridge_paid_plans to service_role;
drop policy if exists deny_anon_authenticated_bridge_paid_plans on public.bridge_paid_plans;
create policy deny_anon_authenticated_bridge_paid_plans
  on public.bridge_paid_plans for all to anon, authenticated
  using (false) with check (false);
comment on table public.bridge_paid_plans is
  'Founder-recorded offline paid plan per user (amount + GST + date). Not a payment-gateway record.';
