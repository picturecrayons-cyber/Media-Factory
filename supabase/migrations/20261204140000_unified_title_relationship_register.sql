-- Unified title relationship register for ownership, commercial counterparties and investment.
-- Additive rollout. Uses the canonical private.* identity/title-owner helpers already
-- present in the Production schema. No existing title owner is rewritten and no
-- relationship is treated as legally verified by this migration.
create table if not exists public.bridge_title_relationships (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  relationship_type text not null check (relationship_type in (
    'PRODUCER','PRODUCTION_BANNER','COPYRIGHT_OWNER','CURRENT_RIGHTS_HOLDER',
    'AUTHORIZED_SIGNATORY','BUYER','DISTRIBUTOR','INVESTOR'
  )),
  party_type text not null check (party_type in ('PERSON','ORGANIZATION')),
  party_user_id text references public.bridge_profiles(user_id) on delete restrict,
  party_organization_id uuid references public.bridge_organizations(id) on delete restrict,
  party_name text not null check (length(btrim(party_name)) > 0),
  party_contact_email text,
  relationship_status text not null default 'CLAIMED'
    check (relationship_status in ('CLAIMED','PENDING_REVIEW','VERIFIED','REJECTED','REVOKED')),
  rights_scope jsonb not null default '{}'::jsonb,
  territory_codes text[] not null default '{}',
  language_codes text[] not null default '{}',
  platform_codes text[] not null default '{}',
  window_start date,
  window_end date,
  agreement_reference text,
  agreement_type text,
  agreement_effective_date date,
  agreement_expiry_date date,
  investment_amount_minor bigint,
  investment_currency char(3),
  participation_basis_points integer,
  financial_record_reference text,
  evidence_document_ids uuid[] not null default '{}',
  claimed_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  reviewed_by text references public.bridge_profiles(user_id) on delete restrict,
  reviewed_at timestamptz,
  review_reason text,
  revoked_at timestamptz,
  revoked_by text references public.bridge_profiles(user_id) on delete restrict,
  revocation_reason text,
  constraint bridge_title_relationship_party_shape check (
    (party_type='PERSON' and party_user_id is not null and party_organization_id is null)
    or (party_type='ORGANIZATION' and party_organization_id is not null and party_user_id is null)
  ),
  constraint bridge_title_relationship_window check (window_end is null or window_start is null or window_end >= window_start),
  constraint bridge_title_relationship_agreement_window check (
    agreement_expiry_date is null or agreement_effective_date is null
    or agreement_expiry_date >= agreement_effective_date
  ),
  constraint bridge_title_relationship_investment_fields check (
    relationship_type <> 'INVESTOR'
    or (
      investment_amount_minor is not null and investment_amount_minor >= 0
      and investment_currency is not null
      and participation_basis_points between 0 and 10000
      and agreement_reference is not null
    )
  ),
  constraint bridge_title_relationship_review_fields check (
    (relationship_status in ('CLAIMED','PENDING_REVIEW') and reviewed_by is null and reviewed_at is null)
    or (relationship_status in ('VERIFIED','REJECTED') and reviewed_by is not null and reviewed_at is not null)
    or (relationship_status='REVOKED' and revoked_by is not null and revoked_at is not null)
  )
);

create index if not exists bridge_title_relationships_title_type_idx
  on public.bridge_title_relationships(title_id, relationship_type, relationship_status);
create index if not exists bridge_title_relationships_party_user_idx
  on public.bridge_title_relationships(party_user_id) where party_user_id is not null;
create index if not exists bridge_title_relationships_party_org_idx
  on public.bridge_title_relationships(party_organization_id) where party_organization_id is not null;

create table if not exists public.bridge_title_relationship_events (
  id uuid primary key default gen_random_uuid(),
  relationship_id uuid not null references public.bridge_title_relationships(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  event_type text not null check (event_type in ('CLAIM_CREATED','REVIEW_APPROVED','REVIEW_REJECTED','RELATIONSHIP_REVOKED')),
  previous_status text,
  new_status text not null,
  actor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  reason text,
  event_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists bridge_title_relationship_events_title_idx
  on public.bridge_title_relationship_events(title_id, created_at desc);
create index if not exists bridge_title_relationship_events_relationship_idx
  on public.bridge_title_relationship_events(relationship_id, created_at desc);

create or replace function public.bridge_title_relationships_guard()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_actor text;
  v_role text;
begin
  v_actor := private.bridge_current_user_id();
  v_role := private.bridge_current_internal_role();
  if tg_op = 'DELETE' then
    raise exception 'Title relationships cannot be deleted; revoke them with a reason';
  end if;
  if tg_op = 'INSERT' then
    if v_actor is null or new.claimed_by <> v_actor
      or new.relationship_status <> 'CLAIMED'
      or not private.bridge_is_title_owner(new.title_id) then
      raise exception 'Only an authorized title owner may submit an unverified relationship claim';
    end if;
    if new.reviewed_by is not null or new.reviewed_at is not null
      or new.revoked_by is not null or new.revoked_at is not null then
      raise exception 'A new relationship claim cannot contain review or revocation fields';
    end if;
    if cardinality(new.evidence_document_ids) > 0 and exists (
      select 1
      from unnest(new.evidence_document_ids) evidence_id
      left join public.bridge_legal_evidence_documents d
        on d.id = evidence_id and d.title_id = new.title_id
      where d.id is null
    ) then
      raise exception 'Evidence references must belong to the same title';
    end if;
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if v_actor is null or v_role <> 'legal_reviewer' or v_actor = old.claimed_by then
      raise exception 'Only an independent Legal Reviewer may decide another party relationship claim';
    end if;
    if (to_jsonb(new) - array['relationship_status','reviewed_by','reviewed_at','review_reason','revoked_at','revoked_by','revocation_reason'])
       <> (to_jsonb(old) - array['relationship_status','reviewed_by','reviewed_at','review_reason','revoked_at','revoked_by','revocation_reason']) then
      raise exception 'Claim details are immutable; submit a new version instead';
    end if;
    if old.relationship_status not in ('CLAIMED','PENDING_REVIEW','VERIFIED')
      or new.relationship_status not in ('VERIFIED','REJECTED','REVOKED') then
      raise exception 'Invalid relationship status transition';
    end if;
    if new.reviewed_by <> v_actor or new.reviewed_at is null then
      raise exception 'Legal decision must record the independent reviewer';
    end if;
    if new.relationship_status='REVOKED' and (new.revoked_by <> v_actor or new.revoked_at is null or nullif(btrim(new.revocation_reason),'') is null) then
      raise exception 'Revocation requires reviewer, timestamp and reason';
    end if;
    return new;
  end if;
  return new;
end;
$$;

create or replace function public.bridge_title_relationships_audit()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_actor text;
  v_type text;
begin
  v_actor := private.bridge_current_user_id();
  if tg_op='INSERT' then
    insert into public.bridge_title_relationship_events(
      relationship_id,title_id,event_type,previous_status,new_status,actor_user_id,event_metadata
    ) values (
      new.id,new.title_id,'CLAIM_CREATED',null,new.relationship_status,new.claimed_by,
      jsonb_build_object('relationship_type',new.relationship_type,'party_type',new.party_type)
    );
    return new;
  end if;
  if tg_op='UPDATE' then
    v_type := case new.relationship_status
      when 'VERIFIED' then 'REVIEW_APPROVED'
      when 'REJECTED' then 'REVIEW_REJECTED'
      when 'REVOKED' then 'RELATIONSHIP_REVOKED'
      else 'CLAIM_CREATED'
    end;
    insert into public.bridge_title_relationship_events(
      relationship_id,title_id,event_type,previous_status,new_status,actor_user_id,reason
    ) values (
      new.id,new.title_id,v_type,old.relationship_status,new.relationship_status,
      coalesce(v_actor,new.reviewed_by,new.revoked_by),coalesce(new.review_reason,new.revocation_reason)
    );
    return new;
  end if;
  return new;
end;
$$;

create or replace function public.bridge_review_title_relationship(
  p_relationship_id uuid,
  p_decision text,
  p_reason text
) returns public.bridge_title_relationships
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor text;
  v_row public.bridge_title_relationships;
begin
  v_actor := private.bridge_current_user_id();
  if v_actor is null or private.bridge_current_internal_role() <> 'legal_reviewer' then
    raise exception 'Independent Legal Reviewer permission required';
  end if;
  if nullif(btrim(p_reason),'') is null then
    raise exception 'A reason is required for every Legal decision';
  end if;
  if p_decision not in ('VERIFIED','REJECTED','REVOKED') then
    raise exception 'Unsupported Legal decision';
  end if;
  select * into v_row from public.bridge_title_relationships
    where id=p_relationship_id for update;
  if not found then raise exception 'Relationship claim not found'; end if;
  if v_row.claimed_by=v_actor then
    raise exception 'A claimant cannot review their own relationship claim';
  end if;
  if p_decision='REVOKED' and v_row.relationship_status <> 'VERIFIED' then
    raise exception 'Only a verified relationship can be revoked';
  end if;
  if p_decision in ('VERIFIED','REJECTED') and v_row.relationship_status not in ('CLAIMED','PENDING_REVIEW') then
    raise exception 'Only pending claims can receive an initial Legal decision';
  end if;
  update public.bridge_title_relationships
    set relationship_status=p_decision,
        reviewed_by=v_actor,
        reviewed_at=now(),
        review_reason=p_reason,
        revoked_by=case when p_decision='REVOKED' then v_actor else revoked_by end,
        revoked_at=case when p_decision='REVOKED' then now() else revoked_at end,
        revocation_reason=case when p_decision='REVOKED' then p_reason else revocation_reason end
    where id=p_relationship_id returning * into v_row;
  return v_row;
end;
$$;

drop trigger if exists bridge_title_relationships_guard_trg on public.bridge_title_relationships;
create trigger bridge_title_relationships_guard_trg
before insert or update or delete on public.bridge_title_relationships
for each row execute function public.bridge_title_relationships_guard();

drop trigger if exists bridge_title_relationships_audit_trg on public.bridge_title_relationships;
create trigger bridge_title_relationships_audit_trg
after insert or update on public.bridge_title_relationships
for each row execute function public.bridge_title_relationships_audit();

create or replace function public.bridge_title_relationship_events_immutable()
returns trigger language plpgsql set search_path = ''
as $$ begin raise exception 'Title relationship audit events are append-only'; end; $$;
drop trigger if exists bridge_title_relationship_events_immutable_trg on public.bridge_title_relationship_events;
create trigger bridge_title_relationship_events_immutable_trg
before update or delete on public.bridge_title_relationship_events
for each row execute function public.bridge_title_relationship_events_immutable();

alter table public.bridge_title_relationships enable row level security;
alter table public.bridge_title_relationship_events enable row level security;
drop policy if exists bridge_title_relationships_read_authorized on public.bridge_title_relationships;
create policy bridge_title_relationships_read_authorized on public.bridge_title_relationships
for select to authenticated using (
  private.bridge_is_title_owner(title_id)
  or private.bridge_current_internal_role()='legal_reviewer'
  or party_user_id=private.bridge_current_user_id()
);
drop policy if exists bridge_title_relationships_owner_claim on public.bridge_title_relationships;
create policy bridge_title_relationships_owner_claim on public.bridge_title_relationships
for insert to authenticated with check (
  claimed_by=private.bridge_current_user_id()
  and relationship_status='CLAIMED'
  and private.bridge_is_title_owner(title_id)
);
drop policy if exists bridge_title_relationship_events_read_authorized on public.bridge_title_relationship_events;
create policy bridge_title_relationship_events_read_authorized on public.bridge_title_relationship_events
for select to authenticated using (
  private.bridge_is_title_owner(title_id)
  or private.bridge_current_internal_role()='legal_reviewer'
  or exists (
    select 1 from public.bridge_title_relationships r
    where r.id=relationship_id and r.party_user_id=private.bridge_current_user_id()
  )
);

revoke all on public.bridge_title_relationships from anon, authenticated;
revoke all on public.bridge_title_relationship_events from anon, authenticated;
grant select, insert on public.bridge_title_relationships to authenticated;
grant select on public.bridge_title_relationship_events to authenticated;
revoke all on function public.bridge_review_title_relationship(uuid,text,text) from public, anon;
grant execute on function public.bridge_review_title_relationship(uuid,text,text) to authenticated;
