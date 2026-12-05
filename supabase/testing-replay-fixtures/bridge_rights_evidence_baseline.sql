-- Disposable replay fixture for the recovered Testing legal-evidence binding migration.
-- SQL is copied from PR #1034 branch fix/bridge-title-evidence-license-ci-20261203,
-- file supabase/production-candidate-migrations/20261203090000_bridge_rights_evidence_baseline.sql
-- (blob 34734fc6cb60678a83ca8f34d4a0824073c8c4af).
-- That source was reconstructed from the verified Testing catalog. It is used
-- ONLY to establish the prerequisite schema on the CI disposable local database.
-- It is NOT a recovered Testing ledger migration and must never be added to
-- supabase/migrations or applied to hosted Testing/Production.
begin;

create unique index if not exists bridge_rights_grants_id_title_uidx
  on public.bridge_rights_grants (id, title_id);

create table if not exists public.bridge_rights_evidence (
  id uuid primary key default gen_random_uuid(),
  title_id text not null,
  rights_grant_id uuid not null,
  evidence_type text not null check (evidence_type in (
    'EXECUTED_AGREEMENT',
    'OWNERSHIP_CHAIN',
    'SIGNATORY_AUTHORITY',
    'MASTER_DISTRIBUTOR_AUTHORITY',
    'SUBLICENSING_AUTHORITY',
    'SIGNED_AMENDMENT',
    'SIGNED_ADDENDUM',
    'RIGHTS_SCHEDULE'
  )),
  related_agreement_evidence_id uuid,
  asset_version_id uuid not null,
  checksum_sha256 char(64) not null
    check (checksum_sha256 ~ '^[0-9a-fA-F]{64}$'),
  submitted_by text not null,
  status text not null default 'PENDING'
    check (status in ('PENDING','VERIFIED','REJECTED')),
  reviewed_by text,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now(),
  constraint bridge_rights_evidence_check check (
    (status = 'PENDING' and reviewed_by is null and reviewed_at is null)
    or (status in ('VERIFIED','REJECTED') and reviewed_by is not null and reviewed_at is not null)
  ),
  constraint bridge_rights_evidence_related_type_check check (
    (evidence_type in ('SIGNED_AMENDMENT','SIGNED_ADDENDUM','RIGHTS_SCHEDULE')
      and related_agreement_evidence_id is not null)
    or
    (evidence_type not in ('SIGNED_AMENDMENT','SIGNED_ADDENDUM','RIGHTS_SCHEDULE')
      and related_agreement_evidence_id is null)
  ),
  constraint bridge_rights_evidence_id_title_id_rights_grant_id_key
    unique (id,title_id,rights_grant_id),
  constraint bridge_rights_evidence_rights_grant_id_evidence_type_asset__key
    unique (rights_grant_id,evidence_type,asset_version_id),
  constraint bridge_rights_evidence_title_id_fkey
    foreign key (title_id) references public.bridge_titles(id) on delete restrict,
  constraint bridge_rights_evidence_rights_grant_id_fkey
    foreign key (rights_grant_id) references public.bridge_rights_grants(id) on delete restrict,
  constraint bridge_rights_evidence_rights_grant_id_title_id_fkey
    foreign key (rights_grant_id,title_id)
    references public.bridge_rights_grants(id,title_id) on delete restrict,
  constraint bridge_rights_evidence_asset_version_id_fkey
    foreign key (asset_version_id) references public.bridge_asset_versions(id) on delete restrict,
  constraint bridge_rights_evidence_related_agreement_evidence_id_fkey
    foreign key (related_agreement_evidence_id)
    references public.bridge_rights_evidence(id) on delete restrict,
  constraint bridge_rights_evidence_related_agreement_evidence_id_title_fkey
    foreign key (related_agreement_evidence_id,title_id,rights_grant_id)
    references public.bridge_rights_evidence(id,title_id,rights_grant_id) on delete restrict
);

create index if not exists bridge_rights_evidence_grant_status_idx
  on public.bridge_rights_evidence (rights_grant_id,status,evidence_type);

alter table public.bridge_rights_evidence enable row level security;
alter table public.bridge_rights_evidence force row level security;
revoke all privileges on table public.bridge_rights_evidence
  from public, anon, authenticated, service_role;

do $$
begin
  if not exists (
    select 1 from pg_policy
    where polrelid='public.bridge_rights_evidence'::regclass
      and polname='deny_browser_access'
  ) then
    create policy deny_browser_access
      on public.bridge_rights_evidence
      for all to anon, authenticated
      using (false) with check (false);
  end if;
end
$$;

commit;
