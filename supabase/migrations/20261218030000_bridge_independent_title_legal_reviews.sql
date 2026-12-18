-- Independent Legal evidence review and separate Super Admin final approval.
-- Additive only: existing rights, title, QC, payment and publication rows are not changed.
create table if not exists public.bridge_legal_review_events (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  grant_id uuid not null references public.bridge_rights_grants(id) on delete restrict,
  reviewer_user_id text not null,
  decision text not null check (decision in ('APPROVE','REJECT')),
  reviewer_note text not null check (length(btrim(reviewer_note)) >= 8),
  created_at timestamptz not null default now()
);

create index if not exists bridge_legal_review_events_title_grant_created_idx
  on public.bridge_legal_review_events(title_id, grant_id, created_at desc);

alter table public.bridge_legal_review_events enable row level security;
revoke all privileges on table public.bridge_legal_review_events from public, anon, authenticated;
grant all privileges on table public.bridge_legal_review_events to postgres, service_role;

create table if not exists public.bridge_founder_rights_approvals (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  grant_id uuid not null references public.bridge_rights_grants(id) on delete restrict,
  approval_gate text not null check (approval_gate in ('FINAL_RIGHTS','FINAL_REJECTION')),
  scope_snapshot jsonb not null,
  note text not null check (length(btrim(note)) >= 8),
  approved_by text not null,
  approved_at timestamptz not null default now()
);

create index if not exists bridge_founder_rights_approvals_title_grant_idx
  on public.bridge_founder_rights_approvals(title_id, grant_id, approved_at desc);

alter table public.bridge_founder_rights_approvals enable row level security;
revoke all privileges on table public.bridge_founder_rights_approvals from public, anon, authenticated;
grant all privileges on table public.bridge_founder_rights_approvals to postgres, service_role;

create or replace function private.bridge_reject_legal_approval_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  raise exception 'Bridge legal review and final approval audit events are immutable';
end;
$$;

revoke all on function private.bridge_reject_legal_approval_mutation() from public, anon, authenticated;

drop trigger if exists bridge_legal_review_events_immutable_rows on public.bridge_legal_review_events;
create trigger bridge_legal_review_events_immutable_rows
before update or delete on public.bridge_legal_review_events
for each row execute function private.bridge_reject_legal_approval_mutation();

drop trigger if exists bridge_founder_rights_approvals_immutable_rows on public.bridge_founder_rights_approvals;
create trigger bridge_founder_rights_approvals_immutable_rows
before update or delete on public.bridge_founder_rights_approvals
for each row execute function private.bridge_reject_legal_approval_mutation();
