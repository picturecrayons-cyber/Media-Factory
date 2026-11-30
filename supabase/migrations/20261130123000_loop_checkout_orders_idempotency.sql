-- Idempotent Loop TVOD checkout order ledger. Server/service role writes only.
create table if not exists public.loop_checkout_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  title_id uuid not null references public.loop_titles(id),
  idempotency_key text not null,
  razorpay_order_id text unique,
  razorpay_payment_id text unique,
  amount_paise integer not null check (amount_paise > 0),
  currency text not null default 'INR' check (currency = 'INR'),
  status text not null default 'creating'
    check (status in ('creating','created','captured','review_required','refunded','failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);

create index if not exists loop_checkout_orders_user_created_idx
  on public.loop_checkout_orders(user_id, created_at desc);
create index if not exists loop_checkout_orders_title_status_idx
  on public.loop_checkout_orders(title_id, status);

alter table public.loop_checkout_orders enable row level security;
drop policy if exists loop_checkout_orders_own_read on public.loop_checkout_orders;
create policy loop_checkout_orders_own_read
  on public.loop_checkout_orders for select to authenticated
  using ((select auth.uid()) = user_id);

revoke all on table public.loop_checkout_orders from public, anon;
revoke insert, update, delete, truncate, references, trigger on table public.loop_checkout_orders from authenticated;
grant select on table public.loop_checkout_orders to authenticated;
