-- Immutable, versioned Bridge owner-submission packages.
-- Source-only migration: apply to Testing only after review; never apply to Production without separate authorization.

alter table public.bridge_title_owner_submissions
  add column if not exists package_version integer not null default 1,
  add column if not exists package_snapshot jsonb not null default '{}'::jsonb;

-- Backfill the legacy v1 package with the title, asset and evidence references
-- that still exist. Mark it explicitly as a legacy reconstruction, not a
-- claim that the old mutable row captured a complete historical snapshot.
update public.bridge_title_owner_submissions s
set package_snapshot = jsonb_build_object(
  'schemaVersion', 1,
  'legacyReconstruction', true,
  'title', jsonb_build_object(
    'id', t.id, 'slug', t.slug, 'name', t.name, 'nameMl', t.name_ml,
    'statusAtMigration', t.status, 'masterKey', t.master_key, 'posterKey', t.poster_key,
    'ownerUserId', s.owner_user_id, 'ownerAccountType', t.owner_account_type,
    'ownerOrganizationId', s.owner_organization_id
  ),
  'assets', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', a.id, 'kind', a.kind, 'byteSize', a.byte_size,
      'storageState', a.storage_business_state, 'restoreState', a.restore_state
    ) order by a.created_at, a.id)
    from public.bridge_assets a where a.title_id = s.title_id
  ), '[]'::jsonb),
  'evidence', coalesce((
    select jsonb_agg(jsonb_build_object(
      'documentId', l.document_id, 'evidenceType', l.evidence_type,
      'fileName', d.file_name, 'documentType', d.document_type,
      'contentType', d.content_type, 'byteSize', d.byte_size,
      'status', d.status, 'linkedAt', l.created_at
    ) order by l.created_at, l.document_id)
    from public.bridge_title_document_links l
    join public.bridge_creator_documents d on d.id = l.document_id
    where l.title_id = s.title_id
  ), '[]'::jsonb)
)
from public.bridge_titles t
where t.id = s.title_id
  and s.package_snapshot = '{}'::jsonb;

alter table public.bridge_title_owner_submissions
  drop constraint if exists bridge_title_owner_submissions_title_id_key;

create unique index if not exists bridge_title_owner_submissions_title_version_uidx
  on public.bridge_title_owner_submissions(title_id, package_version);

create index if not exists bridge_title_owner_submissions_latest_package_idx
  on public.bridge_title_owner_submissions(title_id, package_version desc);

alter table public.bridge_owner_submission_events
  add column if not exists submission_id text,
  add column if not exists package_version integer;

-- Temporarily remove the append-only trigger only inside this transaction so
-- legacy events can be linked to their reconstructed v1 package. Recreate it
-- immediately after the one-time backfill; rollback restores it on failure.
drop trigger if exists bridge_owner_submission_events_immutable
  on public.bridge_owner_submission_events;

update public.bridge_owner_submission_events e
set submission_id = s.id,
    package_version = s.package_version
from public.bridge_title_owner_submissions s
where e.title_id = s.title_id
  and e.submission_id is null;

create trigger bridge_owner_submission_events_immutable
before update or delete on public.bridge_owner_submission_events
for each row execute function public.bridge_reject_owner_submission_event_mutation();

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
