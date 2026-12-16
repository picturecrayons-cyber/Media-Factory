-- TESTING PROJECT ONLY: mirrors the Loop TVOD order contract needed by the webhook.
-- Do not place this file in the production migration stream.
create table if not exists public.loop_tvod_orders (
  id uuid primary key default gen_random_uuid(),
  razorpay_order_id text not null unique,
  user_id uuid not null,
  title_id text not null,
  amount_paise bigint not null check (amount_paise > 0),
  currency text not null default 'INR',
  status text not null default 'created',
  razorpay_payment_id text unique,
  created_at timestamptz not null default now(),
  captured_at timestamptz,
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists loop_tvod_orders_user_created_idx
  on public.loop_tvod_orders (user_id, created_at desc);

alter table public.loop_tvod_orders enable row level security;
revoke all on table public.loop_tvod_orders from public, anon, authenticated;
grant select on table public.loop_tvod_orders to authenticated;
grant all on table public.loop_tvod_orders to service_role;

drop policy if exists loop_tvod_orders_own_read on public.loop_tvod_orders;
create policy loop_tvod_orders_own_read
  on public.loop_tvod_orders
  for select
  to authenticated
  using ((select auth.uid()) = user_id);
