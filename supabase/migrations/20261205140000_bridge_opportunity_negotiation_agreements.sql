-- Extend the existing Bridge opportunity network; no parallel commercial model.
-- New records are server-only and do not grant title rights, playback or delivery.

begin;

alter table public.bridge_commercial_opportunities
  add column if not exists published_by text references public.bridge_profiles(user_id) on delete restrict,
  add column if not exists published_at timestamptz;

alter table public.bridge_opportunity_enquiries
  add column if not exists owner_response text null;

alter table public.bridge_opportunity_offers
  add column if not exists proposer_role text not null default 'PARTICIPANT'
    check (proposer_role in ('OWNER','PARTICIPANT')),
  add column if not exists parent_offer_id uuid references public.bridge_opportunity_offers(id) on delete restrict,
  add column if not exists responded_by text references public.bridge_profiles(user_id) on delete restrict,
  add column if not exists responded_at timestamptz,
  add column if not exists response_note text;

alter table public.bridge_opportunity_negotiation_events
  drop constraint if exists bridge_opportunity_negotiation_events_event_type_check;
alter table public.bridge_opportunity_negotiation_events
  add constraint bridge_opportunity_negotiation_events_event_type_check
  check (event_type in (
    'ENQUIRY_SUBMITTED','ENQUIRY_STATUS_CHANGED','OFFER_SUBMITTED','COUNTEROFFER_SUBMITTED',
    'OFFER_ACCEPTED_IN_PRINCIPLE','OFFER_WITHDRAWN','OFFER_REJECTED','OFFER_EXPIRED',
    'AGREEMENT_CREATED','AGREEMENT_SUBMITTED_FOR_LEGAL','AGREEMENT_LEGAL_APPROVED',
    'AGREEMENT_LEGAL_REJECTED','AGREEMENT_SIGNATURE_RECORDED'
  ));

create table if not exists public.bridge_opportunity_source_clearance_reviews (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.bridge_commercial_opportunities(id) on delete restrict,
  rights_status text not null check (rights_status in ('APPROVED','REJECTED')),
  legal_status text not null check (legal_status in ('APPROVED','REJECTED')),
  evidence_reference text not null check (length(trim(evidence_reference)) between 8 and 500),
  evidence_byte_size bigint not null check (evidence_byte_size > 0),
  evidence_sha256 text not null check (evidence_sha256 ~ '^[a-f0-9]{64}' and length(evidence_sha256)=64),
  evidence_etag text not null check (length(trim(evidence_etag)) > 0),
  reviewer_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  reviewer_note text not null check (length(trim(reviewer_note)) between 8 and 4000),
  reviewed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists bridge_opportunity_source_clearance_reviews_idx
  on public.bridge_opportunity_source_clearance_reviews(opportunity_id,reviewed_at desc);

create table if not exists public.bridge_opportunity_agreement_legal_reviews (
  id uuid primary key default gen_random_uuid(),
  agreement_id uuid not null references public.bridge_opportunity_agreements(id) on delete restrict,
  decision text not null check (decision in ('APPROVED','REJECTED')),
  reviewer_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  reviewer_note text not null check (length(trim(reviewer_note)) between 8 and 4000),
  reviewed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists bridge_opportunity_agreement_legal_reviews_idx
  on public.bridge_opportunity_agreement_legal_reviews(agreement_id,reviewed_at desc);

alter table public.bridge_opportunity_agreements
  add column if not exists document_byte_size bigint,
  add column if not exists document_etag text,
  add column if not exists document_sha256 text check (
    document_sha256 is null or (document_sha256 ~ '^[a-f0-9]{64}' and length(document_sha256)=64)
  ),
  add column if not exists participant_id uuid;

update public.bridge_opportunity_agreements a
set participant_id=e.participant_id
from public.bridge_opportunity_enquiries e
where e.id=a.enquiry_id and a.participant_id is null;

alter table public.bridge_opportunity_agreements
  alter column participant_id set not null,
  add constraint bridge_opportunity_agreements_participant_fk
    foreign key(participant_id) references public.bridge_opportunity_participants(id) on delete restrict,
  add constraint bridge_opportunity_agreements_id_participant_uq unique(id,participant_id),
  add constraint bridge_opportunity_agreements_id_enquiry_uq unique(id,enquiry_id);

create table if not exists public.bridge_opportunity_agreement_signatories (
  id uuid primary key default gen_random_uuid(),
  agreement_id uuid not null references public.bridge_opportunity_agreements(id) on delete restrict,
  participant_id uuid null references public.bridge_opportunity_participants(id) on delete restrict,
  signatory_party text not null check (signatory_party in ('OWNER','PARTICIPANT')),
  signatory_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  signatory_name text not null,
  authority_reference text null,
  signature_status text not null default 'PENDING'
    check (signature_status in ('PENDING','SIGNED','DECLINED','REVOKED')),
  signed_at timestamptz null,
  signature_object_key text null,
  signature_sha256 text null check (
    signature_sha256 is null or (signature_sha256 ~ '^[a-f0-9]{64}' and length(signature_sha256)=64)
  ),
  signature_byte_size bigint null check (signature_byte_size is null or signature_byte_size > 0),
  signature_etag text null,
  evidence_verified_by text null references public.bridge_profiles(user_id) on delete restrict,
  evidence_verified_at timestamptz null,
  created_at timestamptz not null default now(),
  unique(agreement_id,signatory_user_id),
  check ((signatory_party='OWNER') = (participant_id is null)),
  check ((signature_status='SIGNED') = (
    signed_at is not null and signature_object_key is not null and signature_sha256 is not null
    and signature_byte_size is not null and signature_etag is not null
  )),
  check ((evidence_verified_by is null) = (evidence_verified_at is null))
);
create index if not exists bridge_opportunity_agreement_signatories_idx
  on public.bridge_opportunity_agreement_signatories(agreement_id,signature_status);

-- Composite foreign keys ensure every offer, agreement, event and signatory belongs
-- to the same opportunity/enquiry/participant chain.
alter table public.bridge_opportunity_participants
  add constraint bridge_opportunity_participants_id_opportunity_uq unique(id,opportunity_id);

alter table public.bridge_opportunity_enquiries
  add constraint bridge_opportunity_enquiries_id_opportunity_uq unique(id,opportunity_id),
  add constraint bridge_opportunity_enquiries_id_opportunity_participant_uq unique(id,opportunity_id,participant_id),
  add constraint bridge_opportunity_enquiries_participant_opportunity_fk
    foreign key(participant_id,opportunity_id)
    references public.bridge_opportunity_participants(id,opportunity_id) on delete restrict;

alter table public.bridge_opportunity_offers
  add constraint bridge_opportunity_offers_id_enquiry_uq unique(id,enquiry_id),
  add constraint bridge_opportunity_offers_enquiry_participant_fk
    foreign key(enquiry_id,opportunity_id,participant_id)
    references public.bridge_opportunity_enquiries(id,opportunity_id,participant_id) on delete restrict,
  add constraint bridge_opportunity_offers_parent_thread_fk
    foreign key(parent_offer_id,enquiry_id)
    references public.bridge_opportunity_offers(id,enquiry_id) on delete restrict;

alter table public.bridge_opportunity_agreements
  add constraint bridge_opportunity_agreements_enquiry_participant_fk
    foreign key(enquiry_id,opportunity_id,participant_id)
    references public.bridge_opportunity_enquiries(id,opportunity_id,participant_id) on delete restrict,
  add constraint bridge_opportunity_agreements_offer_thread_fk
    foreign key(offer_id,enquiry_id)
    references public.bridge_opportunity_offers(id,enquiry_id) on delete restrict;

alter table public.bridge_opportunity_agreement_signatories
  add constraint bridge_opportunity_agreement_signatories_participant_match_fk
    foreign key(agreement_id,participant_id)
    references public.bridge_opportunity_agreements(id,participant_id) on delete restrict;

alter table public.bridge_opportunity_negotiation_events
  add constraint bridge_opportunity_events_enquiry_opportunity_fk
    foreign key(enquiry_id,opportunity_id)
    references public.bridge_opportunity_enquiries(id,opportunity_id) on delete restrict,
  add constraint bridge_opportunity_events_offer_thread_fk
    foreign key(offer_id,enquiry_id)
    references public.bridge_opportunity_offers(id,enquiry_id) on delete restrict;

-- Investor visibility is a separate Legal-controlled eligibility decision.
-- It is never inferred from Buyer publication or title delivery readiness.
create table if not exists public.bridge_opportunity_investor_eligibility_reviews (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.bridge_commercial_opportunities(id) on delete restrict,
  eligibility_status text not null check (eligibility_status in ('APPROVED','REJECTED')),
  evidence_reference text not null check (length(trim(evidence_reference)) between 8 and 500),
  evidence_byte_size bigint not null check (evidence_byte_size > 0),
  evidence_sha256 text not null check (evidence_sha256 ~ '^[a-f0-9]{64}
alter table public.bridge_opportunity_source_clearance_reviews enable row level security;
alter table public.bridge_opportunity_agreement_legal_reviews enable row level security;
alter table public.bridge_opportunity_agreement_signatories enable row level security;\nalter table public.bridge_opportunity_investor_eligibility_reviews enable row level security;
revoke all on table public.bridge_opportunity_source_clearance_reviews from public,anon,authenticated;
revoke all on table public.bridge_opportunity_agreement_legal_reviews from public,anon,authenticated;
revoke all on table public.bridge_opportunity_agreement_signatories from public,anon,authenticated;\nrevoke all on table public.bridge_opportunity_investor_eligibility_reviews from public,anon,authenticated;

drop trigger if exists bridge_opportunity_source_clearance_reviews_immutable on public.bridge_opportunity_source_clearance_reviews;
create trigger bridge_opportunity_source_clearance_reviews_immutable
before update or delete on public.bridge_opportunity_source_clearance_reviews
for each row execute function public.bridge_reject_commercial_history_mutation();

drop trigger if exists bridge_opportunity_agreement_legal_reviews_immutable on public.bridge_opportunity_agreement_legal_reviews;
create trigger bridge_opportunity_agreement_legal_reviews_immutable
before update or delete on public.bridge_opportunity_agreement_legal_reviews
for each row execute function public.bridge_reject_commercial_history_mutation();

drop trigger if exists bridge_opportunity_investor_eligibility_reviews_immutable on public.bridge_opportunity_investor_eligibility_reviews;\ncreate trigger bridge_opportunity_investor_eligibility_reviews_immutable\nbefore update or delete on public.bridge_opportunity_investor_eligibility_reviews\nfor each row execute function public.bridge_reject_commercial_history_mutation();\n\n-- Agreement execution is not inferred from offer acceptance or signature metadata.
-- A separate evidence-verification and execution gate is intentionally required.

commit;
),
  evidence_etag text not null check (length(trim(evidence_etag)) > 0),
  reviewer_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  reviewer_note text not null check (length(trim(reviewer_note)) between 8 and 4000),
  reviewed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists bridge_opportunity_investor_eligibility_latest_idx
  on public.bridge_opportunity_investor_eligibility_reviews(opportunity_id,reviewed_at desc);

-- One authoritative eligibility predicate is used by publication, discovery and
-- every commercial action. Buyer finished-film checks delegate to the existing
-- Bridge title visibility gate; investor checks require a separate Legal decision.
create or replace function public.bridge_commercial_opportunity_is_eligible(
  p_opportunity_id uuid,
  p_participant_class text
) returns boolean
language plpgsql
stable
set search_path = pg_catalog, public
as $
declare
  v_kind text;
  v_title_id text;
  v_title_status text;
begin
  if p_participant_class not in ('BUYER','INVESTOR') then
    return false;
  end if;
  select o.opportunity_kind,o.source_title_id,t.status
    into v_kind,v_title_id,v_title_status
  from public.bridge_commercial_opportunities o
  join public.bridge_titles t on t.id=o.source_title_id
  where o.id=p_opportunity_id;
  if not found then return false; end if;

  if p_participant_class='INVESTOR' then
    return exists (
      select 1
      from public.bridge_opportunity_investor_eligibility_reviews r
      where r.opportunity_id=p_opportunity_id
        and r.eligibility_status='APPROVED'
        and r.reviewed_at=(
          select max(r2.reviewed_at)
          from public.bridge_opportunity_investor_eligibility_reviews r2
          where r2.opportunity_id=p_opportunity_id
        )
    );
  end if;

  if v_kind='FINISHED_FILM' then
    return v_title_status='LIVE_FOR_BUYERS'
      and public.bridge_title_buyer_visibility(v_title_id);
  end if;

  return exists (
    select 1
    from public.bridge_story_concept_submissions s
    join lateral (
      select r.rights_status,r.legal_status
      from public.bridge_opportunity_source_clearance_reviews r
      where r.opportunity_id=p_opportunity_id
      order by r.reviewed_at desc,r.id desc limit 1
    ) clearance on true
    where s.title_id=v_title_id
      and s.curation_status='INTRODUCED_TO_BUYERS'
      and s.introduced_to_buyers_at is not null
      and clearance.rights_status='APPROVED'
      and clearance.legal_status='APPROVED'
  );
end;
$;
revoke all on function public.bridge_commercial_opportunity_is_eligible(uuid,text) from public,anon,authenticated;

-- These new records remain server-only. No browser-role SELECT or write access.
alter table public.bridge_opportunity_source_clearance_reviews enable row level security;
alter table public.bridge_opportunity_agreement_legal_reviews enable row level security;
alter table public.bridge_opportunity_agreement_signatories enable row level security;
revoke all on table public.bridge_opportunity_source_clearance_reviews from public,anon,authenticated;
revoke all on table public.bridge_opportunity_agreement_legal_reviews from public,anon,authenticated;
revoke all on table public.bridge_opportunity_agreement_signatories from public,anon,authenticated;

drop trigger if exists bridge_opportunity_source_clearance_reviews_immutable on public.bridge_opportunity_source_clearance_reviews;
create trigger bridge_opportunity_source_clearance_reviews_immutable
before update or delete on public.bridge_opportunity_source_clearance_reviews
for each row execute function public.bridge_reject_commercial_history_mutation();

drop trigger if exists bridge_opportunity_agreement_legal_reviews_immutable on public.bridge_opportunity_agreement_legal_reviews;
create trigger bridge_opportunity_agreement_legal_reviews_immutable
before update or delete on public.bridge_opportunity_agreement_legal_reviews
for each row execute function public.bridge_reject_commercial_history_mutation();

-- Agreement execution is not inferred from offer acceptance or signature metadata.
-- A separate evidence-verification and execution gate is intentionally required.

commit;
