-- Internal-only, title-scoped legal evidence access and independent reviewer assignments.
-- This migration adds no title assignments and does not change any ownership or legal status.
create table if not exists public.bridge_legal_title_assignments (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on update restrict on delete restrict,
  reviewer_user_id text not null references public.bridge_profiles(user_id) on update restrict on delete restrict,
  assigned_by text not null references public.bridge_profiles(user_id) on update restrict on delete restrict,
  status text not null default 'ACTIVE',
  assignment_reason text not null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by text references public.bridge_profiles(user_id) on update restrict on delete restrict,
  constraint bridge_legal_title_assignments_status_check
    check (status in ('ACTIVE', 'REVOKED')),
  constraint bridge_legal_title_assignments_reason_check
    check (length(trim(assignment_reason)) between 8 and 1000),
  constraint bridge_legal_title_assignments_revocation_check
    check ((status = 'ACTIVE' and revoked_at is null and revoked_by is null)
        or (status = 'REVOKED' and revoked_at is not null and revoked_by is not null))
);

-- Only one active independent reviewer may be assigned to a title at a time.
create unique index if not exists bridge_legal_title_assignments_one_active_title_idx
  on public.bridge_legal_title_assignments(title_id)
  where status = 'ACTIVE';

create index if not exists bridge_legal_title_assignments_reviewer_active_idx
  on public.bridge_legal_title_assignments(reviewer_user_id, title_id)
  where status = 'ACTIVE';

alter table public.bridge_legal_evidence_reviews
  add column if not exists assignment_id uuid
  references public.bridge_legal_title_assignments(id) on update restrict on delete restrict;

create index if not exists bridge_legal_evidence_reviews_assignment_idx
  on public.bridge_legal_evidence_reviews(assignment_id, reviewed_at desc);

alter table public.bridge_legal_title_assignments enable row level security;
alter table public.bridge_legal_evidence_reviews enable row level security;

-- All reads/writes go through authenticated server functions using the private DB connection.
-- No direct browser role receives access to assignments or review evidence.
revoke all on table public.bridge_legal_title_assignments from public, anon, authenticated;
revoke all on table public.bridge_legal_evidence_reviews from public, anon, authenticated;
grant all on table public.bridge_legal_title_assignments to service_role;
grant all on table public.bridge_legal_evidence_reviews to service_role;

comment on table public.bridge_legal_title_assignments is
  'Private title-specific Legal Reviewer assignment. Application enforces identity, organisation conflict and role checks before every action.';
comment on column public.bridge_legal_evidence_reviews.assignment_id is
  'The active title-specific assignment under which the independent Legal Reviewer recorded this evidence decision.';
