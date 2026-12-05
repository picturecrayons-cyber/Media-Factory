-- Additive Bridge commercial network. No legacy workflow replacement.
-- Production rollout is intentionally separate; apply to Testing only after review.
begin;

create table if not exists public.bridge_commercial_opportunities (
  id uuid primary key default gen_random_uuid(),
  opportunity_type text not null check (opportunity_type in ('FINISHED_FILM','STORY_CONCEPT')),
  title_id text null references public.bridge_titles(id) on delete restrict,
  story_concept_submission_id uuid null references public.bridge_story_concept_submissions(id) on delete restrict,
  owner_user_id text not null,
  owner_organization_id uuid null references public.bridge_organizations(id) on delete restrict,
  status text not null default 'DRAFT'
    check (status in ('DRAFT','INTERNAL_REVIEW','OPEN','PAUSED','CLOSED','WITHDRAWN')),
  currency char(3) not null default 'INR',
  commercial_summary text not null default '',
  opened_at timestamptz null,
  closed_at timestamptz null,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_commercial_opportunity_source_ck check (
    (opportunity_type='FINISHED_FILM' and title_id is not null and story_concept_submission_id is null)
    or
    (opportunity_type='STORY_CONCEPT' and title_id is null and story_concept_submission_id is not null)
  )
);

create unique index if not exists bridge_commercial_opportunity_title_uq
  on public.bridge_commercial_opportunities(title_id) where title_id is not null;
create unique index if not exists bridge_commercial_opportunity_concept_uq
  on public.bridge_commercial_opportunities(story_concept_submission_id)
  where story_concept_submission_id is not null;
create index if not exists bridge_commercial_opportunity_owner_idx
  on public.bridge_commercial_opportunities(owner_user_id,status,updated_at desc);

create table if not exists public.bridge_commercial_participants (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.bridge_commercial_opportunities(id) on delete restrict,
  participant_type text not null check (participant_type in ('BUYER','INVESTOR')),
  user_id text not null,
  organization_id uuid null references public.bridge_organizations(id) on delete restrict,
  access_status text not null default 'INVITED'
    check (access_status in ('INVITED','ACTIVE','REVOKED','EXPIRED')),
  permissions text[] not null default array['OPPORTUNITY_READ']::text[],
  invited_by text not null,
  invited_at timestamptz not null default now(),
  accepted_at timestamptz null,
  expires_at timestamptz null,
  revoked_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_commercial_participant_revocation_ck
    check ((access_status='REVOKED') = (revoked_at is not null)),
  constraint bridge_commercial_participant_expiry_ck
    check (expires_at is null or expires_at > invited_at)
);
create unique index if not exists bridge_commercial_participant_active_uq
  on public.bridge_commercial_participants(opportunity_id,participant_type,user_id)
  where access_status in ('INVITED','ACTIVE');
create index if not exists bridge_commercial_participant_user_idx
  on public.bridge_commercial_participants(user_id,participant_type,access_status,expires_at);

create table if not exists public.bridge_commercial_enquiries (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.bridge_commercial_opportunities(id) on delete restrict,
  participant_id uuid not null references public.bridge_commercial_participants(id) on delete restrict,
  message text not null check (length(trim(message)) between 1 and 8000),
  status text not null default 'SUBMITTED'
    check (status in ('SUBMITTED','ACKNOWLEDGED','DECLINED','CONVERTED_TO_OFFER','WITHDRAWN')),
  submitted_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bridge_commercial_enquiries_opportunity_idx
  on public.bridge_commercial_enquiries(opportunity_id,created_at desc);

create table if not exists public.bridge_commercial_offers (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.bridge_commercial_opportunities(id) on delete restrict,
  participant_id uuid null references public.bridge_commercial_participants(id) on delete restrict,
  counterparty_participant_id uuid null references public.bridge_commercial_participants(id) on delete restrict,
  submitter_role text not null check (submitter_role in ('OWNER','PARTICIPANT')),
  enquiry_id uuid null references public.bridge_commercial_enquiries(id) on delete restrict,
  parent_offer_id uuid null references public.bridge_commercial_offers(id) on delete restrict,
  offer_version integer not null check (offer_version > 0),
  offer_kind text not null check (offer_kind in ('INITIAL','COUNTER','REVISION')),
  terms jsonb not null check (jsonb_typeof(terms)='object'),
  status text not null default 'SUBMITTED'
    check (status in ('SUBMITTED','ACCEPTED_IN_PRINCIPLE','COUNTERED','DECLINED','WITHDRAWN','SUPERSEDED','EXPIRED')),
  submitted_by text not null,
  submitted_at timestamptz not null default now(),
  responded_by text null,
  responded_at timestamptz null,
  response_note text null,
  created_at timestamptz not null default now(),
  constraint bridge_commercial_offer_version_uq unique(opportunity_id,offer_version)
);
create index if not exists bridge_commercial_offers_opportunity_idx
  on public.bridge_commercial_offers(opportunity_id,submitted_at desc);

create table if not exists public.bridge_commercial_negotiation_events (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.bridge_commercial_opportunities(id) on delete restrict,
  participant_id uuid null references public.bridge_commercial_participants(id) on delete restrict,
  offer_id uuid null references public.bridge_commercial_offers(id) on delete restrict,
  event_type text not null check (event_type in (
    'OPPORTUNITY_OPENED','ENQUIRY_SUBMITTED','ENQUIRY_ACKNOWLEDGED','OFFER_SUBMITTED','COUNTEROFFER_SUBMITTED',
    'OFFER_ACCEPTED_IN_PRINCIPLE','OFFER_DECLINED','OFFER_WITHDRAWN',
    'PARTICIPANT_INVITED','PARTICIPANT_ACTIVATED','PARTICIPANT_REVOKED',
    'AGREEMENT_DRAFTED','AGREEMENT_SUBMITTED_FOR_LEGAL','LEGAL_APPROVED','LEGAL_REJECTED',
    'SIGNATURE_RECORDED','AGREEMENT_EXECUTED','AGREEMENT_VOIDED'
  )),
  actor_user_id text not null,
  event_data jsonb not null default '{}'::jsonb check (jsonb_typeof(event_data)='object'),
  created_at timestamptz not null default now()
);
create index if not exists bridge_commercial_events_opportunity_idx
  on public.bridge_commercial_negotiation_events(opportunity_id,created_at desc);

create table if not exists public.bridge_commercial_agreements (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.bridge_commercial_opportunities(id) on delete restrict,
  participant_id uuid not null references public.bridge_commercial_participants(id) on delete restrict,
  accepted_offer_id uuid null references public.bridge_commercial_offers(id) on delete restrict,
  current_version integer not null default 1 check (current_version > 0),
  status text not null default 'DRAFT'
    check (status in ('DRAFT','LEGAL_REVIEW','LEGAL_REJECTED','LEGAL_APPROVED','SIGNING','EXECUTED','VOIDED')),
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bridge_commercial_agreements_opportunity_idx
  on public.bridge_commercial_agreements(opportunity_id,status);

create table if not exists public.bridge_commercial_agreement_versions (
  id uuid primary key default gen_random_uuid(),
  agreement_id uuid not null references public.bridge_commercial_agreements(id) on delete restrict,
  version_number integer not null check (version_number > 0),
  document_object_key text null,
  document_sha256 text null check (document_sha256 is null or document_sha256 ~ '^[a-f0-9]{64}$'),
  terms jsonb not null check (jsonb_typeof(terms)='object'),
  legal_status text not null default 'PENDING'
    check (legal_status in ('PENDING','SUBMITTED','APPROVED','REJECTED')),
  legal_reviewer_user_id text null,
  legal_reviewed_at timestamptz null,
  created_by text not null,
  created_at timestamptz not null default now(),
  constraint bridge_commercial_agreement_version_uq unique(agreement_id,version_number),
  constraint bridge_commercial_agreement_legal_audit_ck check (
    (legal_status in ('APPROVED','REJECTED')) =
    (legal_reviewer_user_id is not null and legal_reviewed_at is not null)
  )
);

create table if not exists public.bridge_commercial_legal_reviews (
  id uuid primary key default gen_random_uuid(),
  agreement_version_id uuid not null references public.bridge_commercial_agreement_versions(id) on delete restrict,
  decision text not null check (decision in ('APPROVED','REJECTED')),
  reviewer_user_id text not null,
  reviewer_note text not null check (length(trim(reviewer_note)) between 8 and 4000),
  reviewed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists bridge_commercial_legal_reviews_version_idx
  on public.bridge_commercial_legal_reviews(agreement_version_id,reviewed_at desc);

create table if not exists public.bridge_commercial_signatories (
  id uuid primary key default gen_random_uuid(),
  agreement_version_id uuid not null references public.bridge_commercial_agreement_versions(id) on delete restrict,
  participant_id uuid null references public.bridge_commercial_participants(id) on delete restrict,
  signatory_party text not null check (signatory_party in ('OWNER','PARTICIPANT')),
  signatory_user_id text not null,
  signatory_name text not null,
  authority_reference text null,
  signature_status text not null default 'PENDING'
    check (signature_status in ('PENDING','SIGNED','DECLINED','REVOKED')),
  signed_at timestamptz null,
  signature_evidence_key text null,
  signature_evidence_sha256 text null check (signature_evidence_sha256 is null or signature_evidence_sha256 ~ '^[a-f0-9]{64} timestamptz not null default now(),
  constraint bridge_commercial_signatory_signature_ck check (
    (signature_status='SIGNED') = (signed_at is not null and signature_evidence_key is not null and signature_evidence_sha256 is not null)
  ),
  constraint bridge_commercial_signatory_version_user_uq unique(agreement_version_id,signatory_user_id)
);

-- All new records are RLS-protected. Direct client writes are deliberately not granted;
-- authenticated reads are limited to opportunity owners, active participants and authorized
-- internal staff. Mutations must pass server-side permission/state-machine checks.
do $$
declare t text;
begin
  foreach t in array array[
    'bridge_commercial_opportunities','bridge_commercial_participants',
    'bridge_commercial_enquiries','bridge_commercial_offers',
    'bridge_commercial_negotiation_events','bridge_commercial_agreements',
    'bridge_commercial_agreement_versions','bridge_commercial_legal_reviews','bridge_commercial_signatories'
  ] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on table public.%I from anon, authenticated',t);
    execute format('grant select on table public.%I to authenticated',t);
  end loop;
end $$;

create or replace function public.bridge_commercial_can_read(p_opportunity_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.bridge_commercial_opportunities o
    where o.id=p_opportunity_id
      and (
        o.owner_user_id=auth.uid()::text
        or exists (
          select 1 from public.bridge_commercial_participants p
          where p.opportunity_id=o.id and p.user_id=auth.uid()::text
            and p.access_status='ACTIVE'
            and (p.expires_at is null or p.expires_at>now())
        )
        or exists (
          select 1 from public.bridge_profiles bp
          where bp.user_id=auth.uid()::text
            and bp.internal_role in ('admin','super_admin')
        )
      )
  );
$$;
revoke all on function public.bridge_commercial_can_read(uuid) from public, anon;
grant execute on function public.bridge_commercial_can_read(uuid) to authenticated;

create or replace function public.bridge_commercial_is_owner(p_opportunity_id uuid)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from public.bridge_commercial_opportunities o
    where o.id=p_opportunity_id and o.owner_user_id=auth.uid()::text)
$$;
create or replace function public.bridge_commercial_is_internal_admin()
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from public.bridge_profiles bp
    where bp.user_id=auth.uid()::text and bp.internal_role in ('admin','super_admin'))
$$;
create or replace function public.bridge_commercial_can_read_participant(p_opportunity_id uuid,p_participant_id uuid)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select public.bridge_commercial_is_owner(p_opportunity_id)
    or public.bridge_commercial_is_internal_admin()
    or exists(select 1 from public.bridge_commercial_participants p
      where p.id=p_participant_id and p.opportunity_id=p_opportunity_id
        and p.user_id=auth.uid()::text and p.access_status='ACTIVE'
        and (p.expires_at is null or p.expires_at>now()))
$$;
create or replace function public.bridge_commercial_can_read_offer(
  p_opportunity_id uuid,p_participant_id uuid,p_counterparty_participant_id uuid)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select public.bridge_commercial_is_owner(p_opportunity_id)
    or public.bridge_commercial_is_internal_admin()
    or exists(select 1 from public.bridge_commercial_participants p
      where p.id in (p_participant_id,p_counterparty_participant_id)
        and p.opportunity_id=p_opportunity_id and p.user_id=auth.uid()::text
        and p.access_status='ACTIVE' and (p.expires_at is null or p.expires_at>now()))
$$;
create or replace function public.bridge_commercial_can_read_agreement(p_agreement_id uuid)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  select exists(
    select 1 from public.bridge_commercial_agreements a
    join public.bridge_commercial_opportunities o on o.id=a.opportunity_id
    left join public.bridge_commercial_participants p on p.id=a.participant_id
    where a.id=p_agreement_id and (
      o.owner_user_id=auth.uid()::text
      or public.bridge_commercial_is_internal_admin()
      or exists(select 1 from public.bridge_profiles bp where bp.user_id=auth.uid()::text
        and bp.internal_role in ('legal_reviewer','super_admin'))
      or (p.user_id=auth.uid()::text and p.access_status='ACTIVE'
        and (p.expires_at is null or p.expires_at>now()))
    )
  )
$$;
revoke all on function public.bridge_commercial_is_owner(uuid) from public,anon;
revoke all on function public.bridge_commercial_is_internal_admin() from public,anon;
revoke all on function public.bridge_commercial_can_read_participant(uuid,uuid) from public,anon;
revoke all on function public.bridge_commercial_can_read_offer(uuid,uuid,uuid) from public,anon;
revoke all on function public.bridge_commercial_can_read_agreement(uuid) from public,anon;
grant execute on function public.bridge_commercial_is_owner(uuid) to authenticated;
grant execute on function public.bridge_commercial_is_internal_admin() to authenticated;
grant execute on function public.bridge_commercial_can_read_participant(uuid,uuid) to authenticated;
grant execute on function public.bridge_commercial_can_read_offer(uuid,uuid,uuid) to authenticated;
grant execute on function public.bridge_commercial_can_read_agreement(uuid) to authenticated;

create policy bridge_commercial_opportunities_read on public.bridge_commercial_opportunities
for select to authenticated using (public.bridge_commercial_can_read(id));
create policy bridge_commercial_participants_read on public.bridge_commercial_participants
for select to authenticated using (
  public.bridge_commercial_is_owner(opportunity_id)
  or public.bridge_commercial_is_internal_admin()
  or user_id=auth.uid()::text
);
create policy bridge_commercial_enquiries_read on public.bridge_commercial_enquiries
for select to authenticated using (public.bridge_commercial_can_read_participant(opportunity_id,participant_id));
create policy bridge_commercial_offers_read on public.bridge_commercial_offers
for select to authenticated using (public.bridge_commercial_can_read_offer(opportunity_id,participant_id,counterparty_participant_id));
create policy bridge_commercial_events_read on public.bridge_commercial_negotiation_events
for select to authenticated using (
  public.bridge_commercial_is_owner(opportunity_id)
  or public.bridge_commercial_is_internal_admin()
  or (participant_id is not null and public.bridge_commercial_can_read_participant(opportunity_id,participant_id))
);
create policy bridge_commercial_agreements_read on public.bridge_commercial_agreements
for select to authenticated using (public.bridge_commercial_can_read_agreement(id));
create policy bridge_commercial_agreement_versions_read on public.bridge_commercial_agreement_versions
for select to authenticated using (public.bridge_commercial_can_read_agreement(agreement_id));
create policy bridge_commercial_legal_reviews_read on public.bridge_commercial_legal_reviews
for select to authenticated using (
  exists(select 1 from public.bridge_profiles bp where bp.user_id=auth.uid()::text
    and bp.internal_role in ('legal_reviewer','super_admin'))
);
create policy bridge_commercial_signatories_read on public.bridge_commercial_signatories
for select to authenticated using (
  public.bridge_commercial_can_read_agreement(
    (select v.agreement_id from public.bridge_commercial_agreement_versions v where v.id=agreement_version_id)
  )
);

commit;
),
  created_at timestamptz not null default now(),
  constraint bridge_commercial_signatory_signature_ck check (
    (signature_status='SIGNED') = (signed_at is not null and signature_evidence_key is not null)
  ),
  constraint bridge_commercial_signatory_version_user_uq unique(agreement_version_id,signatory_user_id)
);

-- All new records are RLS-protected. Direct client writes are deliberately not granted;
-- authenticated reads are limited to opportunity owners, active participants and authorized
-- internal staff. Mutations must pass server-side permission/state-machine checks.
do $$
declare t text;
begin
  foreach t in array array[
    'bridge_commercial_opportunities','bridge_commercial_participants',
    'bridge_commercial_enquiries','bridge_commercial_offers',
    'bridge_commercial_negotiation_events','bridge_commercial_agreements',
    'bridge_commercial_agreement_versions','bridge_commercial_legal_reviews','bridge_commercial_signatories'
  ] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on table public.%I from anon, authenticated',t);
    execute format('grant select on table public.%I to authenticated',t);
  end loop;
end $$;

create or replace function public.bridge_commercial_can_read(p_opportunity_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.bridge_commercial_opportunities o
    where o.id=p_opportunity_id
      and (
        o.owner_user_id=auth.uid()::text
        or exists (
          select 1 from public.bridge_commercial_participants p
          where p.opportunity_id=o.id and p.user_id=auth.uid()::text
            and p.access_status='ACTIVE'
            and (p.expires_at is null or p.expires_at>now())
        )
        or exists (
          select 1 from public.bridge_profiles bp
          where bp.user_id=auth.uid()::text
            and bp.internal_role in ('admin','super_admin')
        )
      )
  );
$$;
revoke all on function public.bridge_commercial_can_read(uuid) from public, anon;
grant execute on function public.bridge_commercial_can_read(uuid) to authenticated;

create policy bridge_commercial_opportunities_read on public.bridge_commercial_opportunities
for select to authenticated using (public.bridge_commercial_can_read(id));
create policy bridge_commercial_participants_read on public.bridge_commercial_participants
for select to authenticated using (public.bridge_commercial_can_read(opportunity_id));
create policy bridge_commercial_enquiries_read on public.bridge_commercial_enquiries
for select to authenticated using (public.bridge_commercial_can_read(opportunity_id));
create policy bridge_commercial_offers_read on public.bridge_commercial_offers
for select to authenticated using (public.bridge_commercial_can_read(opportunity_id));
create policy bridge_commercial_events_read on public.bridge_commercial_negotiation_events
for select to authenticated using (public.bridge_commercial_can_read(opportunity_id));
create policy bridge_commercial_agreements_read on public.bridge_commercial_agreements
for select to authenticated using (
  public.bridge_commercial_can_read(opportunity_id)
  or exists(select 1 from public.bridge_profiles bp where bp.user_id=auth.uid()::text and bp.internal_role in ('legal_reviewer','super_admin'))
);
create policy bridge_commercial_agreement_versions_read on public.bridge_commercial_agreement_versions
for select to authenticated using (
  exists(select 1 from public.bridge_commercial_agreements a
    where a.id=agreement_id and (
      public.bridge_commercial_can_read(a.opportunity_id)
      or exists(select 1 from public.bridge_profiles bp where bp.user_id=auth.uid()::text and bp.internal_role in ('legal_reviewer','super_admin'))
    ))
);
create policy bridge_commercial_legal_reviews_read on public.bridge_commercial_legal_reviews
for select to authenticated using (
  exists(select 1 from public.bridge_profiles bp where bp.user_id=auth.uid()::text and bp.internal_role in ('legal_reviewer','super_admin'))
);
create policy bridge_commercial_signatories_read on public.bridge_commercial_signatories
for select to authenticated using (
  exists(select 1 from public.bridge_commercial_agreement_versions v
    join public.bridge_commercial_agreements a on a.id=v.agreement_id
    where v.id=agreement_version_id and public.bridge_commercial_can_read(a.opportunity_id))
  or exists(select 1 from public.bridge_profiles bp where bp.user_id=auth.uid()::text and bp.internal_role in ('legal_reviewer','super_admin'))
);

commit;
