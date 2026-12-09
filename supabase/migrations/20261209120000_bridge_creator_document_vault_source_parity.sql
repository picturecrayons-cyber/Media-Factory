-- Source-control parity for the private Creator Document Vault and title-scoped
-- reviewer records already present in the Testing environment. These tables are
-- created only when absent; this is not a second vault and introduces no data copy.

create table if not exists public.bridge_creator_documents (
  id text primary key,
  owner_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  owner_account_type text not null check (owner_account_type in ('independent_creator','studio')),
  owner_organization_id text,
  document_type text not null check (document_type in (
    'FINISHED_FILM_AGREEMENT','STORY_CONCEPT_AGREEMENT','DISTRIBUTION_AGREEMENT',
    'OWNERSHIP_CHAIN_OF_TITLE','AUTHOR_ASSIGNMENT','MUSIC_RIGHTS','OTHER'
  )),
  file_name text not null,
  content_type text not null,
  byte_size bigint,
  storage_key text not null unique,
  status text not null default 'PENDING_UPLOAD'
    check (status in ('PENDING_UPLOAD','VERIFIED','REVOKED')),
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  verified_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_creator_documents_owner_scope_check
    check (
      (owner_account_type = 'independent_creator' and owner_organization_id is null)
      or owner_account_type = 'studio'
    )
);

create table if not exists public.bridge_title_document_links (
  id text primary key,
  title_id text not null references public.bridge_titles(id) on delete cascade,
  document_id text not null references public.bridge_creator_documents(id) on delete restrict,
  evidence_type text not null check (evidence_type in (
    'FINISHED_FILM_AGREEMENT','STORY_CONCEPT_AGREEMENT','DISTRIBUTION_AGREEMENT',
    'OWNERSHIP_CHAIN_OF_TITLE','AUTHOR_ASSIGNMENT','MUSIC_RIGHTS','OTHER'
  )),
  linked_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  unique(title_id, document_id, evidence_type)
);

create table if not exists public.bridge_legal_evidence_reviews (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete cascade,
  source_kind text not null check (source_kind in ('creator_document','production_asset')),
  document_id text not null,
  decision text not null check (decision in ('ACCEPTED_AS_EVIDENCE','REQUEST_CHANGES','REJECTED_AS_EVIDENCE')),
  reason text not null check (length(trim(reason)) between 8 and 2000),
  reviewer_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  reviewed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists public.bridge_title_legal_reviewer_assignments (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete cascade,
  reviewer_user_id text not null,
  assigned_by text not null references public.bridge_profiles(user_id) on delete restrict,
  reason text not null check (length(trim(reason)) between 8 and 1000),
  status text not null default 'ACTIVE' check (status in ('ACTIVE','REVOKED')),
  assigned_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by text,
  revoke_reason text,
  created_at timestamptz not null default now(),
  constraint bridge_title_legal_reviewer_assignments_state_check
    check (
      (status = 'ACTIVE' and revoked_at is null and revoked_by is null and revoke_reason is null)
      or (status = 'REVOKED' and revoked_at is not null and revoked_by is not null and revoke_reason is not null)
    )
);

alter table public.bridge_creator_documents enable row level security;
alter table public.bridge_title_document_links enable row level security;
alter table public.bridge_legal_evidence_reviews enable row level security;
alter table public.bridge_title_legal_reviewer_assignments enable row level security;

revoke all on public.bridge_creator_documents from public, anon, authenticated;
revoke all on public.bridge_title_document_links from public, anon, authenticated;
revoke all on public.bridge_legal_evidence_reviews from public, anon, authenticated;
revoke all on public.bridge_title_legal_reviewer_assignments from public, anon, authenticated;
grant select, insert, update on public.bridge_creator_documents to service_role;
grant select, insert on public.bridge_title_document_links to service_role;
grant select, insert on public.bridge_legal_evidence_reviews to service_role;
grant select, insert, update on public.bridge_title_legal_reviewer_assignments to service_role;

do $$
declare
  item record;
begin
  for item in
    select * from (values
      ('bridge_creator_documents', 'bridge_creator_documents_deny_browser'),
      ('bridge_title_document_links', 'bridge_title_document_links_deny_browser'),
      ('bridge_legal_evidence_reviews', 'bridge_legal_evidence_reviews_deny_browser'),
      ('bridge_title_legal_reviewer_assignments', 'bridge_title_legal_reviewer_assignments_deny_browser')
    ) as t(table_name, policy_name)
  loop
    execute format('drop policy if exists %I on public.%I', item.policy_name, item.table_name);
    execute format(
      'create policy %I on public.%I for all to anon, authenticated using (false) with check (false)',
      item.policy_name, item.table_name
    );
  end loop;
end;
$$;
