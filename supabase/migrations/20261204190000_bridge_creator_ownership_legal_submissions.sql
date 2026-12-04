-- Creator Ownership & Legal Submission: private drafts, immutable signed packages and reviewer events.
-- Apply only to isolated Testing after review. Never apply to Production as part of this PR.
create table if not exists public.bridge_owner_legal_drafts (
  id bigserial primary key,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  claimant_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  unique(title_id, claimant_user_id)
);
-- The legacy agreement_sha256 column is used by the service as a SHA-256
-- integrity digest over the entire immutable signed package (payload, generated
-- agreement, signer, consent version/text, title, package version and timestamp).
create table if not exists public.bridge_owner_legal_packages (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  claimant_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  package_version integer not null check (package_version > 0),
  payload jsonb not null,
  generated_agreement text not null,
  agreement_sha256 text not null check (agreement_sha256 ~ '^[a-f0-9]{64}$'),
  signed_name text not null,
  declaration_version text not null,
  signed_at timestamptz not null,
  submitted_at timestamptz not null default now(),
  status text not null default 'SUBMITTED'
    check (status in ('SUBMITTED','UNDER_LEGAL_REVIEW','CORRECTIONS_REQUESTED','APPROVED','REJECTED')),
  unique(title_id, claimant_user_id, package_version)
);
create index if not exists bridge_owner_legal_packages_queue_idx
  on public.bridge_owner_legal_packages(status, submitted_at desc);
create table if not exists public.bridge_owner_legal_package_events (
  id bigserial primary key,
  package_id uuid not null references public.bridge_owner_legal_packages(id) on delete restrict,
  actor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  action text not null check (action in ('SUBMITTED','LEGAL_REVIEW_STARTED','CORRECTIONS_REQUESTED','APPROVED','REJECTED')),
  from_status text,
  to_status text not null,
  reason text,
  created_at timestamptz not null default now(),
  constraint bridge_owner_legal_package_events_reason_check check (reason is null or length(reason) <= 2000)
);
create index if not exists bridge_owner_legal_package_events_package_idx
  on public.bridge_owner_legal_package_events(package_id, created_at desc);
alter table public.bridge_owner_legal_drafts enable row level security;
alter table public.bridge_owner_legal_packages enable row level security;
alter table public.bridge_owner_legal_package_events enable row level security;
revoke all on public.bridge_owner_legal_drafts, public.bridge_owner_legal_packages,
  public.bridge_owner_legal_package_events from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.bridge_owner_legal_drafts to service_role;
grant select, insert on public.bridge_owner_legal_packages to service_role;
grant select, insert on public.bridge_owner_legal_package_events to service_role;
revoke all on sequence public.bridge_owner_legal_drafts_id_seq, public.bridge_owner_legal_package_events_id_seq
  from public, anon, authenticated, service_role;
grant usage, select on sequence public.bridge_owner_legal_drafts_id_seq,
  public.bridge_owner_legal_package_events_id_seq to service_role;
create or replace function public.bridge_reject_owner_legal_package_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Ownership legal packages are immutable';
end;
$$;
create or replace function public.bridge_reject_owner_legal_event_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Ownership legal package history is append-only';
end;
$$;
revoke all on function public.bridge_reject_owner_legal_package_mutation() from public, anon, authenticated;
revoke all on function public.bridge_reject_owner_legal_event_mutation() from public, anon, authenticated;
drop trigger if exists bridge_owner_legal_packages_immutable on public.bridge_owner_legal_packages;
create trigger bridge_owner_legal_packages_immutable before update or delete
  on public.bridge_owner_legal_packages for each row execute function public.bridge_reject_owner_legal_package_mutation();
drop trigger if exists bridge_owner_legal_events_immutable on public.bridge_owner_legal_package_events;
create trigger bridge_owner_legal_events_immutable before update or delete
  on public.bridge_owner_legal_package_events for each row execute function public.bridge_reject_owner_legal_event_mutation();

-- Super Admin intake is a distinct decision from independent Legal review.
create table if not exists public.bridge_owner_legal_intake_events (
  id bigserial primary key,
  package_id uuid not null references public.bridge_owner_legal_packages(id) on delete restrict,
  actor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  action text not null check (action in ('SUBMITTED','ACCEPTED_INTAKE','REQUEST_CORRECTIONS','REJECTED')),
  from_status text,
  to_status text not null check (to_status in ('SUBMITTED','ACCEPTED_INTAKE','CORRECTIONS_REQUESTED','REJECTED')),
  reason text,
  created_at timestamptz not null default now(),
  constraint bridge_owner_legal_intake_events_reason_check check (reason is null or length(reason) <= 2000)
);
create index if not exists bridge_owner_legal_intake_events_package_idx
  on public.bridge_owner_legal_intake_events(package_id,created_at desc);
alter table public.bridge_owner_legal_intake_events enable row level security;
revoke all on public.bridge_owner_legal_intake_events from public,anon,authenticated,service_role;
grant select,insert on public.bridge_owner_legal_intake_events to service_role;
revoke all on sequence public.bridge_owner_legal_intake_events_id_seq from public,anon,authenticated,service_role;
grant usage,select on sequence public.bridge_owner_legal_intake_events_id_seq to service_role;
create or replace function public.bridge_reject_owner_legal_intake_event_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Ownership legal intake history is append-only';
end;
$$;
revoke all on function public.bridge_reject_owner_legal_intake_event_mutation() from public,anon,authenticated;
drop trigger if exists bridge_owner_legal_intake_events_immutable on public.bridge_owner_legal_intake_events;
create trigger bridge_owner_legal_intake_events_immutable before update or delete
  on public.bridge_owner_legal_intake_events for each row execute function public.bridge_reject_owner_legal_intake_event_mutation();
