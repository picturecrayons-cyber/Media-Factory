-- Bridge title ownership and commercial relationship register.
-- Testing-first only. Never apply this migration to Production before authenticated E2E approval.
begin;

alter table public.bridge_titles
  add column if not exists producer_name text,
  add column if not exists production_banner text,
  add column if not exists copyright_owner_name text,
  add column if not exists authorized_signatory_name text,
  add column if not exists ownership_mapping_status text not null default 'UNVERIFIED'
    check (ownership_mapping_status in ('UNVERIFIED','CLAIMED','PARTIALLY_VERIFIED','LEGALLY_VERIFIED','DISPUTED','REVOKED'));

create table if not exists public.bridge_title_relationships (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  relationship_type text not null check (relationship_type in (
    'PRODUCER','PRODUCTION_BANNER','COPYRIGHT_OWNER','CURRENT_RIGHTS_HOLDER',
    'AUTHORIZED_SIGNATORY','BUYER','DISTRIBUTOR','INVESTOR'
  )),
  party_user_id text references public.bridge_profiles(user_id) on delete restrict,
  party_organization_id uuid references public.bridge_organizations(id) on delete restrict,
  party_legal_name text not null check (length(trim(party_legal_name)) between 2 and 240),
  claimed_by text not null references public.bridge_profiles(user_id) on delete restrict,
  status_changed_by text not null references public.bridge_profiles(user_id) on delete restrict,
  relationship_status text not null default 'CLAIMED'
    check (relationship_status in ('CLAIMED','UNDER_LEGAL_REVIEW','LEGALLY_VERIFIED','REJECTED','REVOKED','DISPUTED')),
  evidence_document_ids text[] not null default '{}',
  agreement_reference text,
  effective_from date,
  effective_to date,
  verified_by text references public.bridge_profiles(user_id) on delete restrict,
  verified_at timestamptz,
  verification_notes text,
  revoked_by text references public.bridge_profiles(user_id) on delete restrict,
  revoked_at timestamptz,
  revocation_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_title_relationship_verified_fields check (
    (relationship_status = 'LEGALLY_VERIFIED' and verified_by is not null and verified_at is not null)
    or relationship_status <> 'LEGALLY_VERIFIED'
  ),
  constraint bridge_title_relationship_revoked_fields check (
    (relationship_status = 'REVOKED' and revoked_by is not null and revoked_at is not null and length(trim(coalesce(revocation_reason,''))) >= 5)
    or relationship_status <> 'REVOKED'
  ),
  constraint bridge_title_relationship_date_range check (effective_to is null or effective_from is null or effective_to >= effective_from)
);
create index if not exists bridge_title_relationships_title_type_idx
  on public.bridge_title_relationships(title_id, relationship_type, relationship_status);
create index if not exists bridge_title_relationships_party_idx
  on public.bridge_title_relationships(party_user_id, party_organization_id);

create table if not exists public.bridge_title_relationship_scopes (
  id uuid primary key default gen_random_uuid(),
  relationship_id uuid not null references public.bridge_title_relationships(id) on delete restrict,
  territory_codes text[] not null default '{}',
  language_codes text[] not null default '{}',
  platforms text[] not null default '{}',
  window_start timestamptz,
  window_end timestamptz,
  exclusivity text not null default 'NOT_GRANTED'
    check (exclusivity in ('EXCLUSIVE','NON_EXCLUSIVE','NOT_GRANTED')),
  holdbacks jsonb not null default '[]'::jsonb,
  restrictions jsonb not null default '{}'::jsonb,
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint bridge_title_relationship_scope_dates check (window_end is null or window_start is null or window_end > window_start)
);
create index if not exists bridge_title_relationship_scopes_relationship_idx
  on public.bridge_title_relationship_scopes(relationship_id);

create table if not exists public.bridge_title_investment_agreements (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  relationship_id uuid not null references public.bridge_title_relationships(id) on delete restrict,
  investor_user_id text references public.bridge_profiles(user_id) on delete restrict,
  agreement_reference text not null,
  investment_reference text,
  invested_amount_minor bigint not null check (invested_amount_minor > 0),
  currency char(3) not null default 'INR',
  participation_percent numeric(7,4) check (participation_percent is null or (participation_percent >= 0 and participation_percent <= 100)),
  agreement_document_id text,
  financial_record_document_ids text[] not null default '{}',
  verification_status text not null default 'PENDING'
    check (verification_status in ('PENDING','VERIFIED','REJECTED','REVOKED')),
  verified_by text references public.bridge_profiles(user_id) on delete restrict,
  verified_at timestamptz,
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_title_investment_verified_fields check (
    (verification_status = 'VERIFIED' and verified_by is not null and verified_at is not null)
    or verification_status <> 'VERIFIED'
  )
);
create index if not exists bridge_title_investment_agreements_title_idx
  on public.bridge_title_investment_agreements(title_id, verification_status);

create table if not exists public.bridge_title_relationship_events (
  id bigserial primary key,
  relationship_id uuid not null references public.bridge_title_relationships(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  actor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  action text not null check (action in ('CLAIMED','SUBMITTED_FOR_REVIEW','LEGALLY_VERIFIED','REJECTED','REVOKED','DISPUTED','SCOPE_ADDED','INVESTMENT_RECORDED','INVESTMENT_VERIFIED','INVESTMENT_REVOKED')),
  from_status text,
  to_status text,
  reason text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists bridge_title_relationship_events_history_idx
  on public.bridge_title_relationship_events(title_id, created_at desc, id desc);

-- Every relationship mutation is recorded; event rows are append-only.
create or replace function public.bridge_audit_title_relationship_change()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_actor text;
  v_action text;
  v_from text;
  v_to text;
begin
  if TG_OP = 'DELETE' then
    raise exception 'Title relationship records cannot be deleted; revoke them instead';
  end if;
  if TG_OP = 'INSERT' then
    v_actor := NEW.status_changed_by;
    v_action := 'CLAIMED';
    v_from := null;
    v_to := NEW.relationship_status;
    insert into public.bridge_title_relationship_events
      (relationship_id,title_id,actor_user_id,action,from_status,to_status,metadata)
    values (NEW.id,NEW.title_id,v_actor,v_action,v_from,v_to,
      jsonb_build_object('relationship_type',NEW.relationship_type,'party_legal_name',NEW.party_legal_name));
    return NEW;
  end if;
  if NEW.relationship_status is distinct from OLD.relationship_status then
    v_actor := NEW.status_changed_by;
    v_action := case NEW.relationship_status
      when 'LEGALLY_VERIFIED' then 'LEGALLY_VERIFIED'
      when 'REJECTED' then 'REJECTED'
      when 'REVOKED' then 'REVOKED'
      when 'DISPUTED' then 'DISPUTED'
      when 'UNDER_LEGAL_REVIEW' then 'SUBMITTED_FOR_REVIEW'
      else 'CLAIMED' end;
    insert into public.bridge_title_relationship_events
      (relationship_id,title_id,actor_user_id,action,from_status,to_status,reason)
    values (NEW.id,NEW.title_id,v_actor,v_action,OLD.relationship_status,NEW.relationship_status,
      coalesce(NEW.revocation_reason,NEW.verification_notes));
  end if;
  return NEW;
end;
$$;
create or replace function public.bridge_touch_title_relationship_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  NEW.updated_at := now();
  return NEW;
end;
$$;
revoke all on function public.bridge_audit_title_relationship_change() from public, anon, authenticated;
revoke all on function public.bridge_touch_title_relationship_updated_at() from public, anon, authenticated;
drop trigger if exists bridge_title_relationship_audit on public.bridge_title_relationships;
create trigger bridge_title_relationship_audit
  after insert or update or delete on public.bridge_title_relationships
  for each row execute function public.bridge_audit_title_relationship_change();
drop trigger if exists bridge_title_relationship_touch_updated_at on public.bridge_title_relationships;
create trigger bridge_title_relationship_touch_updated_at
  before update on public.bridge_title_relationships
  for each row execute function public.bridge_touch_title_relationship_updated_at();

create or replace function public.bridge_reject_title_relationship_event_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Title relationship history is append-only';
end;
$$;
revoke all on function public.bridge_reject_title_relationship_event_mutation() from public, anon, authenticated;
drop trigger if exists bridge_title_relationship_events_immutable on public.bridge_title_relationship_events;
create trigger bridge_title_relationship_events_immutable
  before update or delete on public.bridge_title_relationship_events
  for each row execute function public.bridge_reject_title_relationship_event_mutation();

alter table public.bridge_title_relationships enable row level security;
alter table public.bridge_title_relationship_scopes enable row level security;
alter table public.bridge_title_investment_agreements enable row level security;
alter table public.bridge_title_relationship_events enable row level security;
revoke all on public.bridge_title_relationships, public.bridge_title_relationship_scopes,
  public.bridge_title_investment_agreements, public.bridge_title_relationship_events
  from public, anon, authenticated;
grant select, insert, update on public.bridge_title_relationships to service_role;
grant select, insert on public.bridge_title_relationship_scopes to service_role;
grant select, insert, update on public.bridge_title_investment_agreements to service_role;
grant select, insert on public.bridge_title_relationship_events to service_role;
revoke all on sequence public.bridge_title_relationship_events_id_seq from public, anon, authenticated;
grant usage, select on sequence public.bridge_title_relationship_events_id_seq to service_role;


-- Distributor is a separate external identity and organization class.
-- The recovered Studio organization baseline predates the organization_type column.
-- Existing organizations remain classified as Studio until explicitly reclassified.
alter table public.bridge_organizations
  add column if not exists organization_type text not null default 'studio';

alter table public.bridge_profiles
  drop constraint if exists bridge_profiles_account_type_chk;
alter table public.bridge_profiles
  add constraint bridge_profiles_account_type_chk
  check (account_type in ('independent_creator','studio','buyer','distributor','investor','platform_admin'));

alter table public.bridge_organizations
  drop constraint if exists bridge_organizations_type_check;
alter table public.bridge_organizations
  add constraint bridge_organizations_type_check
  check (organization_type in ('creator','studio','buyer','distributor','internal'));

alter table public.bridge_organization_memberships
  drop constraint if exists bridge_organization_memberships_membership_role_check;
alter table public.bridge_organization_memberships
  add constraint bridge_organization_memberships_membership_role_check
  check (membership_role in (
    'owner','admin','member','producer','dit',
    'distributor_acquisitions','distributor_licensing','distributor_finance'
  ));

create index if not exists bridge_organizations_type_status_idx
  on public.bridge_organizations(organization_type,status);

-- Relationship identity fields cannot be rewritten after submission. Changes
-- must be represented by a new relationship claim or an explicit status event.
create or replace function public.bridge_guard_title_relationship_identity()
returns trigger language plpgsql set search_path = '' as $$
begin
  if TG_OP = 'UPDATE' and (
    NEW.title_id is distinct from OLD.title_id
    or NEW.relationship_type is distinct from OLD.relationship_type
    or NEW.party_user_id is distinct from OLD.party_user_id
    or NEW.party_organization_id is distinct from OLD.party_organization_id
    or NEW.party_legal_name is distinct from OLD.party_legal_name
    or NEW.claimed_by is distinct from OLD.claimed_by
  ) then
    raise exception 'Submitted relationship identity is immutable; submit a new claim';
  end if;
  return NEW;
end;
$$;
revoke all on function public.bridge_guard_title_relationship_identity() from public,anon,authenticated;
drop trigger if exists bridge_title_relationship_identity_immutable on public.bridge_title_relationships;
create trigger bridge_title_relationship_identity_immutable
  before update on public.bridge_title_relationships
  for each row execute function public.bridge_guard_title_relationship_identity();


commit;
