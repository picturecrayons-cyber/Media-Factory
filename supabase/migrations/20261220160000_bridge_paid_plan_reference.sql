-- Offline paid-plan safeguards: unique payment reference + explicit source.
alter table public.bridge_paid_plans
  add column if not exists payment_reference text,
  add column if not exists payment_source text not null default 'offline';
create unique index if not exists bridge_paid_plans_payment_reference_uidx
  on public.bridge_paid_plans (payment_reference) where payment_reference is not null;
comment on column public.bridge_paid_plans.payment_reference is
  'Bank/UPI/receipt reference checked by Super Admin for offline payment; unique when present.';
comment on column public.bridge_paid_plans.payment_source is
  'offline = founder-recorded; never a payment-gateway record.';
