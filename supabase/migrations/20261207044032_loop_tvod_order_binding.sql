create table if not exists public.loop_tvod_orders (
  id uuid primary key default gen_random_uuid(),
  razorpay_order_id text not null unique,
  user_id uuid not null references auth.users(id),
  title_id uuid not null references public.loop_titles(id),
  amount_paise bigint not null check (amount_paise > 0),
  currency text not null default 'INR' check (currency = 'INR'),
  status text not null default 'created' check (status in ('created','captured','failed','refunded','reconciliation_required')),
  razorpay_payment_id text unique,
  created_at timestamptz not null default now(),
  captured_at timestamptz,
  metadata jsonb not null default '{}'::jsonb
);
create index if not exists loop_tvod_orders_user_created_idx on public.loop_tvod_orders(user_id,created_at desc);
alter table public.loop_tvod_orders enable row level security;
drop policy if exists loop_tvod_orders_own_read on public.loop_tvod_orders;
create policy loop_tvod_orders_own_read on public.loop_tvod_orders for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.loop_tvod_orders from anon, authenticated;
grant select on public.loop_tvod_orders to authenticated;
grant all on public.loop_tvod_orders to service_role;
