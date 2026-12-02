-- Organization-scoped Studio invitations and membership administration.
-- Server-only control plane. No browser grants; all actions are authenticated server functions.
create table if not exists public.bridge_organization_invites (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.bridge_organizations(id) on delete restrict,
  email text not null,
  membership_role text not null check (membership_role in ('admin','producer','dit','member')),
  token_hash text not null unique,
  invited_by text not null references public.bridge_profiles(user_id) on delete restrict,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint bridge_organization_invites_email_nonempty check (length(trim(email)) > 3),
  constraint bridge_organization_invites_expiry check (expires_at > created_at)
);
create index if not exists bridge_organization_invites_org_pending_idx
  on public.bridge_organization_invites (organization_id, expires_at)
  where accepted_at is null and revoked_at is null;
alter table public.bridge_organization_invites enable row level security;
revoke all privileges on table public.bridge_organization_invites from public, anon, authenticated;
grant select, insert, update, delete on public.bridge_organization_invites to service_role;
