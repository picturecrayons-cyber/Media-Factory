-- Story / Concept paid submission foundation.
-- Additive schema parity only. Hosted Testing/Production migrations remain a separate release action.
-- The fee is ₹1,499 before GST. GST is read from bridge_tax_rates and remains configurable.

begin;

alter table public.bridge_story_concept_submissions
  add column if not exists payment_id text,
  add column if not exists payment_status text not null default 'PENDING',
  add column if not exists paid_at timestamptz,
  add column if not exists fee_certified_at timestamptz,
  add column if not exists treatment_object_key text,
  add column if not exists screenplay_object_key text,
  add column if not exists treatment_pending_object_key text,
  add column if not exists screenplay_pending_object_key text,
  add column if not exists reviewed_by text,
  add column if not exists reviewed_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid='public.bridge_story_concept_submissions'::regclass
      and conname='bridge_story_concept_payment_status_chk'
  ) then
    alter table public.bridge_story_concept_submissions
      add constraint bridge_story_concept_payment_status_chk
      check (payment_status in ('PENDING','PAID','REFUNDED'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid='public.bridge_story_concept_submissions'::regclass
      and conname='bridge_story_concept_submissions_payment_id_fkey'
  ) then
    alter table public.bridge_story_concept_submissions
      add constraint bridge_story_concept_submissions_payment_id_fkey
      foreign key (payment_id) references public.bridge_payments(id) on delete restrict;
  end if;
end $$;

create unique index if not exists bridge_story_concept_payment_unique_idx
  on public.bridge_story_concept_submissions(payment_id)
  where payment_id is not null;
create index if not exists bridge_story_concept_payment_status_idx
  on public.bridge_story_concept_submissions(payment_status,curation_status,created_at desc);

alter table public.bridge_payments
  add column if not exists service_code text,
  add column if not exists subtotal_paise bigint,
  add column if not exists tax_paise bigint,
  add column if not exists pricing_rate_version integer,
  add column if not exists tax_rate_id uuid,
  add column if not exists provider_fee_paise bigint,
  add column if not exists provider_tax_paise bigint,
  add column if not exists refunded_amount_paise bigint not null default 0,
  add column if not exists chargeback_amount_paise bigint not null default 0,
  add column if not exists provider_failure_reason text;

create table if not exists public.bridge_story_concept_checkout_intents (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  title_id text not null unique references public.bridge_titles(id) on delete restrict,
  idempotency_key text not null,
  payload jsonb not null,
  service_rate_id uuid not null references public.bridge_service_rates(id) on delete restrict,
  tax_rate_id uuid not null references public.bridge_tax_rates(id) on delete restrict,
  rate_version integer not null,
  subtotal_paise bigint not null check (subtotal_paise = 149900),
  tax_paise bigint not null check (tax_paise >= 0),
  total_paise bigint not null check (total_paise = subtotal_paise + tax_paise),
  provider_order_id text unique,
  payment_id text unique references public.bridge_payments(id) on delete restrict,
  status text not null default 'CREATED'
    check (status in ('CREATED','ORDERED','PAID','FAILED','EXPIRED')),
  expires_at timestamptz not null default (now() + interval '30 minutes'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,idempotency_key)
);

create index if not exists bridge_story_concept_checkout_user_idx
  on public.bridge_story_concept_checkout_intents(user_id,created_at desc);
create index if not exists bridge_story_concept_checkout_status_idx
  on public.bridge_story_concept_checkout_intents(status,expires_at);

alter table public.bridge_story_concept_checkout_intents enable row level security;
revoke all on public.bridge_story_concept_checkout_intents from public,anon,authenticated;
grant all on public.bridge_story_concept_checkout_intents to service_role;

create table if not exists public.bridge_story_concept_review_events (
  id uuid primary key default gen_random_uuid(),
  concept_id uuid not null references public.bridge_story_concept_submissions(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  from_status text,
  to_status text not null,
  actor_user_id text references public.bridge_profiles(user_id) on delete restrict,
  note text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists bridge_story_concept_review_events_concept_idx
  on public.bridge_story_concept_review_events(concept_id,created_at,id);

create table if not exists public.bridge_story_concept_notifications (
  id uuid primary key default gen_random_uuid(),
  concept_id uuid not null references public.bridge_story_concept_submissions(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  recipient_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  message text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists bridge_story_concept_notifications_recipient_idx
  on public.bridge_story_concept_notifications(recipient_user_id,created_at desc);

alter table public.bridge_story_concept_review_events enable row level security;
alter table public.bridge_story_concept_notifications enable row level security;
revoke all on public.bridge_story_concept_review_events,public.bridge_story_concept_notifications
  from public,anon,authenticated;
grant all on public.bridge_story_concept_review_events,public.bridge_story_concept_notifications
  to service_role;

do $policy$
begin
  if not exists (
    select 1 from pg_policy
    where polrelid='public.bridge_story_concept_review_events'::regclass
      and polname='deny_browser_access'
  ) then
    create policy deny_browser_access
      on public.bridge_story_concept_review_events
      for all to anon,authenticated
      using (false) with check (false);
  end if;
  if not exists (
    select 1 from pg_policy
    where polrelid='public.bridge_story_concept_notifications'::regclass
      and polname='deny_browser_access'
  ) then
    create policy deny_browser_access
      on public.bridge_story_concept_notifications
      for all to anon,authenticated
      using (false) with check (false);
  end if;
end $policy$;

insert into public.bridge_service_catalog
  (code,category,name,description,why,classification,pricing_method,unit_label,customer_visible,active)
values
  ('STORY_CONCEPT_NETWORK_SUBMISSION','SUBMISSION','Story / Concept Network Submission',
   'Submit a story or concept for paid review and a written decision.',
   'A one-time submission fee funds editorial intake and review; payment does not guarantee acceptance or a buyer deal.',
   'BILLABLE','FIXED','submission',true,true)
on conflict (code) do update
set description=excluded.description,
    why=excluded.why,
    classification=excluded.classification,
    pricing_method=excluded.pricing_method,
    unit_label=excluded.unit_label,
    customer_visible=true,
    active=true,
    updated_at=now();

update public.bridge_service_rates
set active=false,
    effective_to=coalesce(effective_to,now()),
    source_note='Superseded by founder-approved ₹1,499 Story / Concept submission fee before GST.'
where service_code='STORY_CONCEPT_NETWORK_SUBMISSION'
  and active=true
  and base_price_paise is distinct from 149900;

insert into public.bridge_service_rates
  (service_code,version,currency,base_price_paise,minimum_price_paise,active,source,effective_from,
   cost_basis_paise,target_margin_percent,pricing_config,source_note)
select 'STORY_CONCEPT_NETWORK_SUBMISSION',
       coalesce(max(version),0)+1,
       'INR',149900,149900,true,'ADMIN_CONFIG',now(),
       null,null,'{"feeBasis":"one_time_submission","gst":"configured_separately"}'::jsonb,
       'Founder-approved ₹1,499 one-time fee before applicable GST.'
from public.bridge_service_rates
where service_code='STORY_CONCEPT_NETWORK_SUBMISSION'
having not exists (
  select 1 from public.bridge_service_rates
  where service_code='STORY_CONCEPT_NETWORK_SUBMISSION'
    and active=true and base_price_paise=149900
    and effective_from<=now() and (effective_to is null or effective_to>now())
);

-- Do not invent a GST rate in a schema migration.
-- Finance must configure the applicable INR GST rate in bridge_tax_rates before checkout is enabled.
-- Story / Concept checkout fails closed when no active rate exists.

commit;
