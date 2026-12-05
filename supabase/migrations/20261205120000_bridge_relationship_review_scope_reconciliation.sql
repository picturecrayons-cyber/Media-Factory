-- Additive reconciliation for the existing Testing relationship register.
-- Keeps existing relationship rows, event IDs, event history, and status vocabulary.
-- This migration is intended for the isolated Testing branch only.
begin;

create table if not exists public.bridge_title_relationship_review_assignments (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  reviewer_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  assigned_by text not null references public.bridge_profiles(user_id) on delete restrict,
  active boolean not null default true,
  assignment_reason text not null check (length(btrim(assignment_reason)) between 8 and 1000),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by text references public.bridge_profiles(user_id) on delete restrict,
  constraint bridge_title_relationship_review_assignment_revocation
    check ((active and revoked_at is null and revoked_by is null)
      or (not active and revoked_at is not null and revoked_by is not null))
);
create unique index if not exists bridge_title_relationship_review_assignment_active_uq
  on public.bridge_title_relationship_review_assignments(title_id, reviewer_user_id)
  where active;
create index if not exists bridge_title_relationship_review_assignment_reviewer_idx
  on public.bridge_title_relationship_review_assignments(reviewer_user_id, active, title_id);

create or replace function bridge_private.can_review_relationship_title(p_title_id text)
returns boolean
language sql stable security definer
set search_path = ''
as $function$
  select
    bridge_private.current_internal_role() = 'super_admin'
    or exists (
      select 1
      from public.bridge_title_relationship_review_assignments a
      where a.title_id = p_title_id
        and a.reviewer_user_id = bridge_private.current_user_id()
        and a.active
    );
$function$;
revoke all on function bridge_private.can_review_relationship_title(text) from public, anon;
grant execute on function bridge_private.can_review_relationship_title(text) to authenticated, service_role;

alter table public.bridge_title_relationship_review_assignments enable row level security;
revoke all on public.bridge_title_relationship_review_assignments from public, anon, authenticated;
grant select, insert, update on public.bridge_title_relationship_review_assignments to authenticated, service_role;

drop policy if exists bridge_title_relationship_review_assignments_read on public.bridge_title_relationship_review_assignments;
create policy bridge_title_relationship_review_assignments_read
on public.bridge_title_relationship_review_assignments
for select to authenticated
using (
  reviewer_user_id = bridge_private.current_user_id()
  or bridge_private.current_internal_role() = 'super_admin'
);

drop policy if exists bridge_title_relationship_review_assignments_manage on public.bridge_title_relationship_review_assignments;
create policy bridge_title_relationship_review_assignments_manage
on public.bridge_title_relationship_review_assignments
for all to authenticated
using (bridge_private.current_internal_role() = 'super_admin')
with check (
  bridge_private.current_internal_role() = 'super_admin'
  and exists (
    select 1 from public.bridge_profiles p
    where p.user_id = reviewer_user_id and p.internal_role = 'legal_reviewer'
  )
);

-- Legal reviewers may see relationship records and immutable event history only
-- for titles explicitly assigned to them. Super Admin retains governance visibility.
drop policy if exists bridge_title_relationships_read_authorized on public.bridge_title_relationships;
create policy bridge_title_relationships_read_authorized
on public.bridge_title_relationships
for select to authenticated
using (
  bridge_private.can_manage_title(title_id)
  or bridge_private.can_review_relationship_title(title_id)
  or party_user_id = bridge_private.current_user_id()
);

drop policy if exists bridge_title_relationship_events_read_authorized on public.bridge_title_relationship_events;
create policy bridge_title_relationship_events_read_authorized
on public.bridge_title_relationship_events
for select to authenticated
using (
  bridge_private.can_manage_title(title_id)
  or bridge_private.can_review_relationship_title(title_id)
  or exists (
    select 1 from public.bridge_title_relationships r
    where r.id = bridge_title_relationship_events.relationship_id
      and r.party_user_id = bridge_private.current_user_id()
  )
);

-- An independent Creator/Studio may submit an ownership claim without being
-- the canonical owner. This creates only a CLAIMED record; it cannot update
-- bridge_titles ownership or grant title-management, rights, QC, or playback.
drop policy if exists bridge_title_relationships_owner_claim on public.bridge_title_relationships;
create policy bridge_title_relationships_owner_claim
on public.bridge_title_relationships
for insert to authenticated
with check (
  claimed_by = bridge_private.current_user_id()
  and relationship_status = 'CLAIMED'
  and (
    (
      relationship_type in ('PRODUCER','PRODUCTION_BANNER','COPYRIGHT_OWNER','CURRENT_RIGHTS_HOLDER','AUTHORIZED_SIGNATORY')
      and party_type = 'PERSON'
      and party_user_id = bridge_private.current_user_id()
      and exists (
        select 1 from public.bridge_profiles p
        where p.user_id = bridge_private.current_user_id()
          and p.account_type in ('independent_creator','studio')
          and p.internal_role is null
      )
    )
    or (
      relationship_type = 'BUYER'
      and exists (select 1 from public.bridge_profiles p
        where p.user_id = bridge_private.current_user_id()
          and p.account_type = 'buyer' and p.internal_role is null)
      and party_user_id = bridge_private.current_user_id()
    )
    or (
      relationship_type = 'DISTRIBUTOR'
      and party_type = 'ORGANIZATION'
      and exists (
        select 1 from public.bridge_organization_memberships m
        join public.bridge_organizations o on o.id = m.organization_id
        where m.organization_id = party_organization_id
          and m.user_id = bridge_private.current_user_id()
          and m.status = 'active' and o.status = 'active'
          and o.organization_type = 'distributor'
          and m.membership_role in ('owner','admin','distributor_acquisitions','distributor_licensing')
      )
    )
    or (
      relationship_type = 'INVESTOR'
      and party_type = 'PERSON'
      and party_user_id = bridge_private.current_user_id()
      and exists (select 1 from public.bridge_profiles p
        where p.user_id = bridge_private.current_user_id()
          and p.account_type = 'investor' and p.internal_role is null)
    )
  )
);

commit;
