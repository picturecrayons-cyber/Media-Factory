-- Studio owner/admin invitations with role-scoped, single-use acceptance.
-- Reuses the canonical membership and audit tables; no duplicate membership ledger.
create table if not exists public.bridge_studio_member_invites (
  id text primary key,
  organization_id uuid not null references public.bridge_organizations(id) on delete restrict,
  invitee_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  invitee_email text not null,
  invited_by text not null references public.bridge_profiles(user_id) on delete restrict,
  invited_role text not null default 'member'
    check (invited_role in ('admin', 'member', 'producer', 'dit')),
  token_hash text not null unique,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'rejected', 'revoked')),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  rejected_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_studio_member_invites_terminal_state_chk check (
    (status = 'accepted' and accepted_at is not null and rejected_at is null and revoked_at is null)
    or (status = 'rejected' and accepted_at is null and rejected_at is not null and revoked_at is null)
    or (status = 'revoked' and accepted_at is null and rejected_at is null and revoked_at is not null)
    or (status = 'pending' and accepted_at is null and rejected_at is null and revoked_at is null)
  )
);
alter table public.bridge_studio_member_invites
  add column if not exists invited_role text not null default 'member';
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'bridge_studio_member_invites_invited_role_chk'
      and conrelid = 'public.bridge_studio_member_invites'::regclass
  ) then
    alter table public.bridge_studio_member_invites
      add constraint bridge_studio_member_invites_invited_role_chk
      check (invited_role in ('admin', 'member', 'producer', 'dit'));
  end if;
end $$;
create index if not exists bridge_studio_member_invites_invitee_idx
  on public.bridge_studio_member_invites (invitee_user_id, created_at desc);
create index if not exists bridge_studio_member_invites_org_idx
  on public.bridge_studio_member_invites (organization_id, created_at desc);
create unique index if not exists bridge_studio_member_invites_one_pending_per_pair
  on public.bridge_studio_member_invites (organization_id, invitee_user_id)
  where status = 'pending';
alter table public.bridge_studio_member_invites enable row level security;
alter table public.bridge_studio_member_invites force row level security;
revoke all privileges on table public.bridge_studio_member_invites from public, anon, authenticated;
