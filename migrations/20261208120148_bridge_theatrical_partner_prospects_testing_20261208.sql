-- Testing-first theatrical distribution partner prospect workflow.
-- Server-only tables: no browser role receives direct table access.
create table if not exists public.bridge_partner_prospects (
  id uuid primary key default gen_random_uuid(),
  organization_name text not null,
  normalized_organization_name text generated always as (lower(regexp_replace(trim(organization_name), '\\s+', ' ', 'g'))) stored,
  partner_type text not null default 'THEATRICAL_DISTRIBUTION_PARTNER',
  status text not null default 'DUE_DILIGENCE_PENDING',
  primary_contact_name text not null,
  primary_contact_email text not null,
  territory_codes text[] not null default '{}',
  business_scope text not null default 'THEATRICAL_DISTRIBUTION',
  source_type text not null default 'INBOUND_EMAIL',
  source_received_on date,
  source_subject text,
  source_attachment_name text,
  legal_identity_status text not null default 'PENDING',
  financial_capacity_status text not null default 'NOT_VERIFIED',
  exhibitor_network_status text not null default 'NOT_VERIFIED',
  licensing_buyer_status text not null default 'PENDING',
  evidence_checklist jsonb not null default '[]'::jsonb,
  internal_notes text not null default '',
  created_by text not null default 'testing_onboarding_seed',
  updated_by text not null default 'testing_onboarding_seed',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_partner_prospects_name_nonempty check (length(trim(organization_name)) >= 2),
  constraint bridge_partner_prospects_email_nonempty check (length(trim(primary_contact_email)) > 3),
  constraint bridge_partner_prospects_partner_type_check check (partner_type = 'THEATRICAL_DISTRIBUTION_PARTNER'),
  constraint bridge_partner_prospects_status_check check (status in ('DUE_DILIGENCE_PENDING','UNDER_REVIEW','APPROVED','DECLINED','ARCHIVED')),
  constraint bridge_partner_prospects_territory_codes_check check (cardinality(territory_codes) between 1 and 20),
  constraint bridge_partner_prospects_business_scope_check check (business_scope = 'THEATRICAL_DISTRIBUTION'),
  constraint bridge_partner_prospects_legal_identity_status_check check (legal_identity_status in ('PENDING','VERIFIED','REJECTED')),
  constraint bridge_partner_prospects_financial_capacity_status_check check (financial_capacity_status in ('NOT_VERIFIED','UNDER_REVIEW','VERIFIED','REJECTED')),
  constraint bridge_partner_prospects_exhibitor_network_status_check check (exhibitor_network_status in ('NOT_VERIFIED','UNDER_REVIEW','VERIFIED','REJECTED')),
  constraint bridge_partner_prospects_licensing_buyer_status_check check (licensing_buyer_status in ('PENDING','NOT_APPLIED','UNDER_REVIEW','APPROVED','REJECTED')),
  constraint bridge_partner_prospects_evidence_checklist_check check (jsonb_typeof(evidence_checklist) = 'array')
);

create table if not exists public.bridge_partner_prospect_events (
  id uuid primary key default gen_random_uuid(),
  prospect_id uuid not null references public.bridge_partner_prospects(id) on delete restrict,
  event_type text not null,
  actor_id text not null,
  actor_type text not null,
  reason text not null,
  before_state jsonb not null default '{}'::jsonb,
  after_state jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint bridge_partner_prospect_events_actor_type_check check (actor_type in ('SYSTEM','ADMIN','SUPER_ADMIN')),
  constraint bridge_partner_prospect_events_event_type_check check (event_type in ('PROSPECT_CREATED','STATUS_CHANGED','EVIDENCE_RECORDED','DUE_DILIGENCE_UPDATED','PARTNER_APPROVED','PARTNER_DECLINED','NOTE_ADDED')),
  constraint bridge_partner_prospect_events_reason_check check (length(trim(reason)) between 8 and 2000)
);

create unique index if not exists bridge_partner_prospects_org_email_uidx
  on public.bridge_partner_prospects (normalized_organization_name, lower(primary_contact_email));
create index if not exists bridge_partner_prospects_status_created_idx
  on public.bridge_partner_prospects (status, created_at desc);
create index if not exists bridge_partner_prospect_events_prospect_created_idx
  on public.bridge_partner_prospect_events (prospect_id, created_at desc);

alter table public.bridge_partner_prospects enable row level security;
alter table public.bridge_partner_prospects force row level security;
alter table public.bridge_partner_prospect_events enable row level security;
alter table public.bridge_partner_prospect_events force row level security;
revoke all on public.bridge_partner_prospects from anon, authenticated;
revoke all on public.bridge_partner_prospect_events from anon, authenticated;
grant all on public.bridge_partner_prospects to service_role;
grant all on public.bridge_partner_prospect_events to service_role;

insert into public.bridge_partner_prospects (
  organization_name, partner_type, status, primary_contact_name, primary_contact_email,
  territory_codes, business_scope, source_type, source_received_on, source_subject,
  source_attachment_name, legal_identity_status, financial_capacity_status,
  exhibitor_network_status, licensing_buyer_status, evidence_checklist, internal_notes
) values (
  'Mahajan International', 'THEATRICAL_DISTRIBUTION_PARTNER', 'DUE_DILIGENCE_PENDING',
  'Akshay Mahajan', 'akmahajan89@gmail.com', array['IN-DL','IN-UP','IN-PB'],
  'THEATRICAL_DISTRIBUTION', 'INBOUND_EMAIL', date '2026-12-08',
  'Mahajan International – Distribution Partnership for Your Upcoming Films',
  'MAHAJAN_INTERNATIONAL_INC-Brief.pdf', 'PENDING', 'NOT_VERIFIED', 'NOT_VERIFIED', 'PENDING',
  jsonb_build_array(
    jsonb_build_object('item','Legal business name, registration proof and GSTIN','status','PENDING'),
    jsonb_build_object('item','Company address and authorised signatory','status','PENDING'),
    jsonb_build_object('item','Current Delhi, Uttar Pradesh and East Punjab exhibitor references','status','PENDING'),
    jsonb_build_object('item','Recent theatrical distribution examples','status','PENDING'),
    jsonb_build_object('item','Sample distributor agreement and settlement terms','status','PENDING'),
    jsonb_build_object('item','Production house or rights-holder references','status','PENDING'),
    jsonb_build_object('item','Confirmation of theatrical-only versus additional rights acquisition','status','PENDING')
  ),
  'Submitted company profile and claims are unverified. Prospect classification only. No buyer account, title access, licensing rights, download permissions, financial access or entitlements.'
) on conflict (normalized_organization_name, lower(primary_contact_email)) do nothing;

insert into public.bridge_partner_prospect_events (prospect_id,event_type,actor_id,actor_type,reason,before_state,after_state)
select p.id,'PROSPECT_CREATED','testing_onboarding_seed','SYSTEM',
  'Initial Testing-only classification of inbound theatrical distribution partnership enquiry',
  '{}'::jsonb,
  jsonb_build_object('status',p.status,'partner_type',p.partner_type,'territory_codes',p.territory_codes)
from public.bridge_partner_prospects p
where lower(p.organization_name)='mahajan international'
and not exists (
  select 1 from public.bridge_partner_prospect_events e
  where e.prospect_id=p.id and e.event_type='PROSPECT_CREATED'
);
