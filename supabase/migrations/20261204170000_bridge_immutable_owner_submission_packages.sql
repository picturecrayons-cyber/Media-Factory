-- Immutable, versioned Bridge owner-submission packages.
-- Source-only migration: apply to Testing only after review; never apply to Production without separate authorization.

alter table public.bridge_title_owner_submissions
  add column if not exists package_version integer not null default 1,
  add column if not exists package_snapshot jsonb not null default '{}'::jsonb;

alter table public.bridge_title_owner_submissions
  drop constraint if exists bridge_title_owner_submissions_title_id_key;

create unique index if not exists bridge_title_owner_submissions_title_version_uidx
  on public.bridge_title_owner_submissions(title_id, package_version);

create index if not exists bridge_title_owner_submissions_latest_package_idx
  on public.bridge_title_owner_submissions(title_id, package_version desc);

alter table public.bridge_owner_submission_events
  add column if not exists submission_id text,
  add column if not exists package_version integer;

update public.bridge_owner_submission_events e
set submission_id = s.id,
    package_version = s.package_version
from public.bridge_title_owner_submissions s
where e.title_id = s.title_id
  and e.submission_id is null;

alter table public.bridge_owner_submission_events
  add constraint bridge_owner_submission_events_submission_fk
  foreign key (submission_id) references public.bridge_title_owner_submissions(id) on delete restrict;

create index if not exists bridge_owner_submission_events_package_idx
  on public.bridge_owner_submission_events(submission_id, created_at desc, id desc);

create or replace function public.bridge_reject_owner_submission_package_mutation()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception 'Owner submission packages are immutable; create a new version';
end;
$function$;

revoke all on function public.bridge_reject_owner_submission_package_mutation() from public, anon, authenticated;

drop trigger if exists bridge_owner_submission_packages_immutable
  on public.bridge_title_owner_submissions;
create trigger bridge_owner_submission_packages_immutable
before update or delete on public.bridge_title_owner_submissions
for each row execute function public.bridge_reject_owner_submission_package_mutation();

-- Existing event rows remain append-only. New events must reference the exact package version.
alter table public.bridge_owner_submission_events
  add constraint bridge_owner_submission_events_package_version_check
  check (package_version is null or package_version > 0);

-- Package tables are private server-side records; no direct client API access.
alter table public.bridge_title_owner_submissions enable row level security;
revoke all on table public.bridge_title_owner_submissions from public, anon, authenticated;
alter table public.bridge_owner_submission_events enable row level security;
revoke all on table public.bridge_owner_submission_events from public, anon, authenticated;
