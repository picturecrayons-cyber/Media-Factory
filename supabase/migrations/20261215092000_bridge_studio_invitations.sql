-- Private, single-use invitations for organization-scoped Studio membership.
-- The table is service/server-only; no browser Data API access is granted.
create table if not exists public.bridge_studio_invites (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.bridge_organizations(id) on delete restrict,
  email text not null check (length(trim(email)) > 3),
  membership_role text not null check (membership_role in (
    'admin','producer','finance','project_member','read_only','dit','member'
  )),
  token_hash text not null unique check (length(token_hash) = 64),
  invited_by text not null references public.bridge_profiles(user_id) on delete restrict,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint bridge_studio_invites_expiry_after_creation
    check (expires_at > created_at)
);

create unique index if not exists bridge_studio_invites_one_pending_per_org_email
  on public.bridge_studio_invites (organization_id, lower(trim(email)))
  where accepted_at is null and revoked_at is null;

alter table public.bridge_studio_invites enable row level security;
revoke all privileges on table public.bridge_studio_invites from public, anon, authenticated;
