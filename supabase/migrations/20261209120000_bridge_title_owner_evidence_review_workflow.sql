-- Title-specific owner evidence intake and independent reviewer workflow.
-- Additive and fail-closed. This migration is source-only until separately approved
-- for a specific Production change; Testing replay is the first validation target.

create table if not exists public.bridge_title_evidence_requirements (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  evidence_key text not null,
  label text not null,
  reviewer_role text not null check (reviewer_role in ('LEGAL','RIGHTS','QC','DISTRIBUTION')),
  status text not null default 'MISSING'
    check (status in ('MISSING','RECEIVED','VERIFIED','REJECTED')),
  latest_document_id uuid,
  updated_by text references public.bridge_profiles(user_id) on delete restrict,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique(title_id, evidence_key),
  unique(id, title_id)
);

create table if not exists public.bridge_title_evidence_documents (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  requirement_id uuid not null,
  uploaded_by text not null references public.bridge_profiles(user_id) on delete restrict,
  storage_bucket text not null default 'bridge-legal-evidence'
    check (storage_bucket = 'bridge-legal-evidence'),
  storage_path text not null unique,
  original_file_name text not null,
  content_type text not null check (content_type = 'application/pdf'),
  file_size_bytes bigint not null check (file_size_bytes between 1 and 20971520),
  sha256_hex text not null check (sha256_hex ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  unique(id, title_id),
  foreign key (requirement_id, title_id)
    references public.bridge_title_evidence_requirements(id, title_id) on delete restrict
);

alter table public.bridge_title_evidence_requirements
  add constraint bridge_title_evidence_requirements_latest_document_fk
  foreign key (latest_document_id, id) references public.bridge_title_evidence_documents(id, title_id)
  on delete restrict;

create table if not exists public.bridge_title_evidence_reviewer_assignments (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  reviewer_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  reviewer_role text not null check (reviewer_role in ('LEGAL','RIGHTS','QC','DISTRIBUTION')),
  assigned_by text not null references public.bridge_profiles(user_id) on delete restrict,
  assigned_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique(title_id, reviewer_user_id, reviewer_role, assigned_at)
);

create table if not exists public.bridge_title_evidence_reviews (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  requirement_id uuid not null,
  document_id uuid not null,
  reviewer_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  reviewer_role text not null check (reviewer_role in ('LEGAL','RIGHTS','QC','DISTRIBUTION')),
  decision text not null check (decision in ('VERIFIED','REJECTED')),
  note text not null check (length(trim(note)) between 3 and 4000),
  created_at timestamptz not null default now(),
  foreign key (requirement_id, title_id)
    references public.bridge_title_evidence_requirements(id, title_id) on delete restrict,
  foreign key (document_id, title_id)
    references public.bridge_title_evidence_documents(id, title_id) on delete restrict
);

create table if not exists public.bridge_title_evidence_events (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  requirement_id uuid,
  document_id uuid,
  actor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  event_type text not null check (event_type in ('REQUIREMENT_CREATED','DOCUMENT_RECEIVED','DOCUMENT_REJECTED','DOCUMENT_VERIFIED','REVIEW_ASSIGNED','REVIEW_REVOKED')),
  event_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  foreign key (requirement_id, title_id)
    references public.bridge_title_evidence_requirements(id, title_id) on delete restrict,
  foreign key (document_id, title_id)
    references public.bridge_title_evidence_documents(id, title_id) on delete restrict
);

create index if not exists bridge_title_evidence_requirements_title_idx
  on public.bridge_title_evidence_requirements(title_id, reviewer_role, status);
create index if not exists bridge_title_evidence_documents_title_idx
  on public.bridge_title_evidence_documents(title_id, created_at desc);
create unique index if not exists bridge_title_evidence_assignments_active_unique
  on public.bridge_title_evidence_reviewer_assignments(title_id, reviewer_user_id, reviewer_role)
  where revoked_at is null;
create index if not exists bridge_title_evidence_assignments_actor_idx
  on public.bridge_title_evidence_reviewer_assignments(reviewer_user_id, reviewer_role)
  where revoked_at is null;
create index if not exists bridge_title_evidence_reviews_title_idx
  on public.bridge_title_evidence_reviews(title_id, reviewer_role, created_at desc);
create index if not exists bridge_title_evidence_events_title_idx
  on public.bridge_title_evidence_events(title_id, created_at desc);

alter table public.bridge_title_evidence_requirements enable row level security;
alter table public.bridge_title_evidence_documents enable row level security;
alter table public.bridge_title_evidence_reviewer_assignments enable row level security;
alter table public.bridge_title_evidence_reviews enable row level security;
alter table public.bridge_title_evidence_events enable row level security;

revoke all on public.bridge_title_evidence_requirements from public, anon, authenticated;
revoke all on public.bridge_title_evidence_documents from public, anon, authenticated;
revoke all on public.bridge_title_evidence_reviewer_assignments from public, anon, authenticated;
revoke all on public.bridge_title_evidence_reviews from public, anon, authenticated;
revoke all on public.bridge_title_evidence_events from public, anon, authenticated;
grant all on public.bridge_title_evidence_requirements to service_role;
grant all on public.bridge_title_evidence_documents to service_role;
grant all on public.bridge_title_evidence_reviewer_assignments to service_role;
grant all on public.bridge_title_evidence_reviews to service_role;
grant all on public.bridge_title_evidence_events to service_role;

-- Immutable append-only evidence history. Only the requirement's current status
-- is mutable; each state change must have a corresponding immutable event/review.
create or replace function private.bridge_reject_evidence_history_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Evidence history is append-only';
end;
$$;
revoke all on function private.bridge_reject_evidence_history_mutation() from public, anon, authenticated;

drop trigger if exists bridge_title_evidence_documents_immutable on public.bridge_title_evidence_documents;
create trigger bridge_title_evidence_documents_immutable
before update or delete on public.bridge_title_evidence_documents
for each row execute function private.bridge_reject_evidence_history_mutation();

drop trigger if exists bridge_title_evidence_reviews_immutable on public.bridge_title_evidence_reviews;
create trigger bridge_title_evidence_reviews_immutable
before update or delete on public.bridge_title_evidence_reviews
for each row execute function private.bridge_reject_evidence_history_mutation();

drop trigger if exists bridge_title_evidence_events_immutable on public.bridge_title_evidence_events;
create trigger bridge_title_evidence_events_immutable
before update or delete on public.bridge_title_evidence_events
for each row execute function private.bridge_reject_evidence_history_mutation();

-- A private bucket: owners may upload into their own title folder but cannot
-- list, download, replace, or delete submitted legal evidence. Reviewer access
-- is title- and discipline-assignment-scoped. Internal Admin/Super Admin may
-- inspect; only assigned reviewers can create decisions through server APIs.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('bridge-legal-evidence', 'bridge-legal-evidence', false, 20971520, array['application/pdf'])
on conflict (id) do update set
  public = false,
  file_size_limit = 20971520,
  allowed_mime_types = array['application/pdf'];

drop policy if exists bridge_evidence_owner_upload on storage.objects;
create policy bridge_evidence_owner_upload on storage.objects
for insert to authenticated
with check (
  bucket_id = 'bridge-legal-evidence'
  and array_length(storage.foldername(name), 1) = 2
  and exists (
    select 1
    from public.bridge_titles t
    join public.bridge_title_evidence_requirements r
      on r.title_id = t.id
    where t.id = (storage.foldername(name))[1]
      and r.id::text = (storage.foldername(name))[2]
      and (
        t.owner_user_id = private.bridge_current_user_id()
        or (
          t.owner_account_type = 'studio'
          and exists (
            select 1 from public.bridge_organization_memberships m
            where m.organization_id = t.owner_organization_id
              and m.user_id = private.bridge_current_user_id()
              and m.status = 'active'
          )
        )
      )
  )
);

drop policy if exists bridge_evidence_reviewer_read on storage.objects;
create policy bridge_evidence_reviewer_read on storage.objects
for select to authenticated
using (
  bucket_id = 'bridge-legal-evidence'
  and exists (
    select 1
    from public.bridge_title_evidence_requirements r
    join public.bridge_titles t on t.id = r.title_id
    where r.title_id = (storage.foldername(name))[1]
      and r.id::text = (storage.foldername(name))[2]
      and (
        private.bridge_current_internal_role() in ('admin','super_admin')
        or exists (
          select 1
          from public.bridge_title_evidence_reviewer_assignments a
          where a.title_id = t.id
            and a.reviewer_user_id = private.bridge_current_user_id()
            and a.reviewer_role = r.reviewer_role
            and a.revoked_at is null
        )
      )
  )
);

-- No UPDATE/DELETE policy exists by design: evidence cannot be overwritten or
-- deleted by owners/reviewers through Storage. A correction is a new document.
