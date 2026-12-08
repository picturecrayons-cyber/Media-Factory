-- Title-scoped independent Legal Reviewer assignments.
-- Writes are performed only by the Bridge server using its service role.
create table if not exists public.bridge_title_legal_reviewer_assignments (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete cascade,
  reviewer_user_id text not null,
  assigned_by text not null,
  reason text not null check (length(trim(reason)) between 8 and 1000),
  status text not null default 'ACTIVE' check (status in ('ACTIVE','REVOKED')),
  assigned_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by text,
  revoke_reason text,
  created_at timestamptz not null default now(),
  check (
    (status = 'ACTIVE' and revoked_at is null and revoked_by is null and revoke_reason is null)
    or
    (status = 'REVOKED' and revoked_at is not null and revoked_by is not null and revoke_reason is not null)
  )
);
create unique index if not exists bridge_title_legal_reviewer_active_unique
  on public.bridge_title_legal_reviewer_assignments(title_id, reviewer_user_id)
  where status = 'ACTIVE' and revoked_at is null;
create index if not exists bridge_title_legal_reviewer_assignments_user_idx
  on public.bridge_title_legal_reviewer_assignments(reviewer_user_id, status, title_id);
alter table public.bridge_title_legal_reviewer_assignments enable row level security;
