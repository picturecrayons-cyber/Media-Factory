-- Additive, server-only commercial opportunity network.
-- This migration creates isolated records; it does not alter legacy deals,
-- buyer-title grants, investor assignments, rights, QC, payment or publication.
-- Application handlers must use requireVerifiedActor and re-check canonical gates.

create table if not exists public.bridge_commercial_opportunities (
  id uuid primary key default gen_random_uuid(),
  opportunity_kind text not null check (opportunity_kind in ('STORY_CONCEPT','FINISHED_FILM')),
  source_title_id text not null references public.bridge_titles(id) on delete restrict,
  owner_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  publication_state text not null default 'DRAFT'
    check (publication_state in ('DRAFT','BUYER_DISCOVERABLE','INVESTOR_DISCOVERABLE','CLOSED','WITHDRAWN')),
  buyer_visibility boolean not null default false,
  investor_visibility boolean not null default false,
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  updated_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((publication_state <> 'BUYER_DISCOVERABLE' or buyer_visibility) and (publication_state <> 'INVESTOR_DISCOVERABLE' or investor_visibility))
);
create unique index if not exists bridge_commercial_opportunities_source_uq
  on public.bridge_commercial_opportunities(source_title_id);
create index if not exists bridge_commercial_opportunities_owner_idx
  on public.bridge_commercial_opportunities(owner_user_id, created_at desc);
create index if not exists bridge_commercial_opportunities_discovery_idx
  on public.bridge_commercial_opportunities(publication_state, opportunity_kind)
  where buyer_visibility or investor_visibility;

create table if not exists public.bridge_opportunity_participants (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.bridge_commercial_opportunities(id) on delete restrict,
  participant_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  participant_class text not null check (participant_class in ('BUYER','INVESTOR')),
  grant_status text not null default 'ACTIVE' check (grant_status in ('ACTIVE','REVOKED','EXPIRED')),
  granted_by text not null references public.bridge_profiles(user_id) on delete restrict,
  grant_source text not null check (grant_source in ('SUPER_ADMIN_INVITE','OWNER_REQUEST_APPROVED','EXISTING_VERIFIED_ASSIGNMENT')),
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check ((grant_status = 'REVOKED') = (revoked_at is not null))
);
create unique index if not exists bridge_opportunity_participants_active_uidx
  on public.bridge_opportunity_participants(opportunity_id, participant_user_id, participant_class)
  where grant_status = 'ACTIVE';
create index if not exists bridge_opportunity_participants_actor_idx
  on public.bridge_opportunity_participants(participant_user_id, participant_class, opportunity_id)
  where grant_status = 'ACTIVE';

create table if not exists public.bridge_opportunity_enquiries (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.bridge_commercial_opportunities(id) on delete restrict,
  participant_id uuid not null references public.bridge_opportunity_participants(id) on delete restrict,
  participant_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  participant_class text not null check (participant_class in ('BUYER','INVESTOR')),
  message text not null check (length(trim(message)) between 1 and 10000),
  status text not null default 'SUBMITTED'
    check (status in ('SUBMITTED','UNDER_REVIEW','RESPONDED','WITHDRAWN','CLOSED')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, opportunity_id, participant_id)
);
create index if not exists bridge_opportunity_enquiries_participant_idx
  on public.bridge_opportunity_enquiries(participant_user_id, participant_class, created_at desc);

create table if not exists public.bridge_opportunity_offers (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.bridge_commercial_opportunities(id) on delete restrict,
  enquiry_id uuid not null references public.bridge_opportunity_enquiries(id) on delete restrict,
  participant_id uuid not null references public.bridge_opportunity_participants(id) on delete restrict,
  proposer_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  version integer not null check (version > 0),
  offer_status text not null default 'SUBMITTED'
    check (offer_status in ('SUBMITTED','COUNTERED','ACCEPTED_IN_PRINCIPLE','WITHDRAWN','REJECTED','EXPIRED')),
  terms jsonb not null check (jsonb_typeof(terms) = 'object'),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  unique (enquiry_id, version)
);
create index if not exists bridge_opportunity_offers_enquiry_idx
  on public.bridge_opportunity_offers(enquiry_id, version desc);

create table if not exists public.bridge_opportunity_negotiation_events (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.bridge_commercial_opportunities(id) on delete restrict,
  enquiry_id uuid not null references public.bridge_opportunity_enquiries(id) on delete restrict,
  offer_id uuid references public.bridge_opportunity_offers(id) on delete restrict,
  actor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  event_type text not null check (event_type in
    ('ENQUIRY_SUBMITTED','ENQUIRY_STATUS_CHANGED','OFFER_SUBMITTED','COUNTEROFFER_SUBMITTED',
     'OFFER_ACCEPTED_IN_PRINCIPLE','OFFER_WITHDRAWN','OFFER_REJECTED','OFFER_EXPIRED','AGREEMENT_CREATED')),
  event_payload jsonb not null default '{}'::jsonb check (jsonb_typeof(event_payload) = 'object'),
  created_at timestamptz not null default now()
);
create index if not exists bridge_opportunity_negotiation_events_thread_idx
  on public.bridge_opportunity_negotiation_events(enquiry_id, created_at, id);

create table if not exists public.bridge_opportunity_agreements (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.bridge_commercial_opportunities(id) on delete restrict,
  enquiry_id uuid not null references public.bridge_opportunity_enquiries(id) on delete restrict,
  offer_id uuid references public.bridge_opportunity_offers(id) on delete restrict,
  version integer not null check (version > 0),
  agreement_status text not null default 'DRAFT'
    check (agreement_status in ('DRAFT','LEGAL_REVIEW','LEGAL_APPROVED','EXECUTED','REJECTED','SUPERSEDED')),
  terms jsonb not null check (jsonb_typeof(terms) = 'object'),
  document_reference text,
  legal_reviewed_by text references public.bridge_profiles(user_id) on delete restrict,
  legal_reviewed_at timestamptz,
  executed_at timestamptz,
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (enquiry_id, version),
  check ((agreement_status in ('LEGAL_APPROVED','EXECUTED')) = (legal_reviewed_at is not null and legal_reviewed_by is not null)),
  check ((agreement_status = 'EXECUTED') = (executed_at is not null))
);
create index if not exists bridge_opportunity_agreements_thread_idx
  on public.bridge_opportunity_agreements(enquiry_id, version desc);

create table if not exists public.bridge_commercial_network_audit (
  id bigint generated always as identity primary key,
  opportunity_id uuid references public.bridge_commercial_opportunities(id) on delete restrict,
  actor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);
create index if not exists bridge_commercial_network_audit_opportunity_idx
  on public.bridge_commercial_network_audit(opportunity_id, created_at desc);

-- No browser-role access. All reads/writes are mediated by authenticated Bridge
-- server handlers using the application identity, not auth.uid()-based policies.
do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'bridge_commercial_opportunities',
    'bridge_opportunity_participants',
    'bridge_opportunity_enquiries',
    'bridge_opportunity_offers',
    'bridge_opportunity_negotiation_events',
    'bridge_opportunity_agreements',
    'bridge_commercial_network_audit'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on table public.%I from public, anon, authenticated', table_name);
  end loop;
end $$;

-- Immutable negotiation and audit histories: state changes belong in new rows.
create or replace function public.bridge_reject_commercial_history_mutation()
returns trigger language plpgsql as $$
begin
  raise exception 'Commercial history is append-only';
end;
$$;

drop trigger if exists bridge_opportunity_negotiation_events_immutable on public.bridge_opportunity_negotiation_events;
create trigger bridge_opportunity_negotiation_events_immutable
before update or delete on public.bridge_opportunity_negotiation_events
for each row execute function public.bridge_reject_commercial_history_mutation();

drop trigger if exists bridge_commercial_network_audit_immutable on public.bridge_commercial_network_audit;
create trigger bridge_commercial_network_audit_immutable
before update or delete on public.bridge_commercial_network_audit
for each row execute function public.bridge_reject_commercial_history_mutation();
