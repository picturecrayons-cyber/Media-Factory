-- Owner claim legal package and independent Legal review.
-- Source-only: apply to isolated Testing after migration review; never Production without separate approval.

create table if not exists public.bridge_owner_legal_drafts (
  id text primary key,
  claim_submission_id text not null references public.bridge_title_owner_submissions(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  claimant_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  draft_version integer not null default 1 check (draft_version > 0),
  package_data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by text not null references public.bridge_profiles(user_id) on delete restrict,
  unique (claim_submission_id)
);

create table if not exists public.bridge_owner_legal_packages (
  id text primary key,
  claim_submission_id text not null references public.bridge_title_owner_submissions(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  claimant_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  package_version integer not null check (package_version > 0),
  package_snapshot jsonb not null,
  package_sha256 text not null check (package_sha256 ~ '^[a-f0-9]{64}$'),
  submitted_by text not null references public.bridge_profiles(user_id) on delete restrict,
  submitted_at timestamptz not null default now(),
  unique (claim_submission_id, package_version)
);

create table if not exists public.bridge_owner_legal_events (
  id bigserial primary key,
  legal_package_id text not null references public.bridge_owner_legal_packages(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  package_version integer not null check (package_version > 0),
  action text not null check (action in ('SUBMITTED','APPROVED','REQUEST_CORRECTIONS','REJECTED')),
  from_status text,
  to_status text not null check (to_status in ('LEGAL_REVIEW_PENDING','LEGAL_APPROVED','LEGAL_CORRECTIONS_REQUIRED','LEGAL_REJECTED')),
  actor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  reason text,
  created_at timestamptz not null default now()
);

create index if not exists bridge_owner_legal_queue_idx
  on public.bridge_owner_legal_events(to_status, created_at desc);
create index if not exists bridge_owner_legal_package_title_idx
  on public.bridge_owner_legal_packages(title_id, package_version desc);
create index if not exists bridge_owner_legal_events_package_idx
  on public.bridge_owner_legal_events(legal_package_id, created_at desc, id desc);

create or replace function public.bridge_reject_owner_legal_package_mutation()
returns trigger language plpgsql set search_path = ''
as $function$
begin
  raise exception 'Submitted legal packages are immutable; create a new version';
end;
$function$;
revoke all on function public.bridge_reject_owner_legal_package_mutation() from public, anon, authenticated;
drop trigger if exists bridge_owner_legal_packages_immutable on public.bridge_owner_legal_packages;
create trigger bridge_owner_legal_packages_immutable
before update or delete on public.bridge_owner_legal_packages
for each row execute function public.bridge_reject_owner_legal_package_mutation();

create or replace function public.bridge_reject_owner_legal_event_mutation()
returns trigger language plpgsql set search_path = ''
as $function$
begin
  raise exception 'Legal review events are append-only';
end;
$function$;
revoke all on function public.bridge_reject_owner_legal_event_mutation() from public, anon, authenticated;
drop trigger if exists bridge_owner_legal_events_immutable on public.bridge_owner_legal_events;
create trigger bridge_owner_legal_events_immutable
before update or delete on public.bridge_owner_legal_events
for each row execute function public.bridge_reject_owner_legal_event_mutation();

alter table public.bridge_owner_legal_drafts enable row level security;
alter table public.bridge_owner_legal_packages enable row level security;
alter table public.bridge_owner_legal_events enable row level security;
revoke all on table public.bridge_owner_legal_drafts from public, anon, authenticated;
revoke all on table public.bridge_owner_legal_packages from public, anon, authenticated;
revoke all on table public.bridge_owner_legal_events from public, anon, authenticated;
