-- Candidate migration for the Bridge Investor Deal Workflow.
-- ISOLATED DEVELOPMENT ONLY. Do not apply to Production without separate Founder approval.
-- This stores deal-stage metadata and evidence references only; it does not collect
-- money, create payment orders, transfer rights, or assign title ownership.

create table if not exists public.bridge_investor_deals (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  investor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  source_enquiry_id uuid references public.bridge_channel_enquiries(id) on delete set null,
  stage text not null default 'INTEREST_RECEIVED' check (stage in (
    'INTEREST_RECEIVED','DUE_DILIGENCE','PROPOSAL_SUBMITTED','TERM_SHEET_ISSUED',
    'AGREEMENT_PENDING','AGREEMENT_EXECUTED','FUNDING_PENDING','FUNDED','DECLINED','WITHDRAWN'
  )),
  proposal_amount_paise bigint check (proposal_amount_paise is null or proposal_amount_paise > 0),
  verified_funding_amount_paise bigint check (verified_funding_amount_paise is null or verified_funding_amount_paise > 0),
  participation_percent numeric(7,4) check (participation_percent is null or participation_percent between 0 and 100),
  investment_reference text,
  term_sheet_document_id text,
  executed_agreement_document_id text,
  funding_evidence_reference text,
  funding_verified_by text references public.bridge_profiles(user_id) on delete restrict,
  funding_verified_at timestamptz,
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_investor_deals_funding_evidence_check check (
    stage <> 'FUNDED' or (
      executed_agreement_document_id is not null
      and funding_evidence_reference is not null
      and verified_funding_amount_paise is not null
      and funding_verified_by is not null
      and funding_verified_at is not null
    )
  ),
  unique (title_id, investor_user_id, source_enquiry_id)
);

create table if not exists public.bridge_investor_deal_events (
  id uuid primary key default gen_random_uuid(),
  deal_id uuid not null references public.bridge_investor_deals(id) on delete restrict,
  from_stage text,
  to_stage text not null,
  note text not null check (char_length(trim(note)) between 4 and 2000),
  evidence_reference text,
  actor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now()
);

create index if not exists bridge_investor_deals_investor_idx
  on public.bridge_investor_deals (investor_user_id, updated_at desc);
create index if not exists bridge_investor_deals_title_idx
  on public.bridge_investor_deals (title_id, updated_at desc);
create index if not exists bridge_investor_deals_stage_idx
  on public.bridge_investor_deals (stage, updated_at desc);
create index if not exists bridge_investor_deal_events_deal_idx
  on public.bridge_investor_deal_events (deal_id, created_at desc);

alter table public.bridge_investor_deals enable row level security;
alter table public.bridge_investor_deals force row level security;
alter table public.bridge_investor_deal_events enable row level security;
alter table public.bridge_investor_deal_events force row level security;
revoke all on public.bridge_investor_deals from public, anon, authenticated, service_role;
revoke all on public.bridge_investor_deal_events from public, anon, authenticated, service_role;
grant select, insert, update on public.bridge_investor_deals to service_role;
grant select, insert on public.bridge_investor_deal_events to service_role;

drop policy if exists deny_browser_bridge_investor_deals on public.bridge_investor_deals;
create policy deny_browser_bridge_investor_deals
  on public.bridge_investor_deals for all to anon, authenticated using (false) with check (false);
drop policy if exists deny_browser_bridge_investor_deal_events on public.bridge_investor_deal_events;
create policy deny_browser_bridge_investor_deal_events
  on public.bridge_investor_deal_events for all to anon, authenticated using (false) with check (false);

comment on table public.bridge_investor_deals is
  'Bridge-mediated investor diligence and agreement workflow. Funding is recorded only from separately reconciled evidence; no payment collection is performed.';
comment on table public.bridge_investor_deal_events is
  'Append-only audit history for Investor Deal stage changes.';
