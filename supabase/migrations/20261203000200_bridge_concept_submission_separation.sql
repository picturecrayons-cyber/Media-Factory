-- Canonical Story / Concept intake is independent of finished-film titles.
-- Historical title-linked rows are copied for preservation and explicitly marked
-- payment-unverified; they cannot enter paid curation automatically.
create table if not exists public.bridge_concept_submissions (
  id uuid primary key default gen_random_uuid(),
  legacy_title_id text references public.bridge_titles(id) on delete set null,
  owner_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  owner_account_type text not null check (owner_account_type in ('independent_creator','studio')),
  owner_organization_id uuid references public.bridge_organizations(id) on delete restrict,
  working_title text not null,
  logline text not null,
  synopsis text not null,
  language text not null default 'Malayalam',
  genre text[] not null default '{}',
  estimated_budget_range text,
  target_platforms text[] not null default '{}',
  treatment_url text,
  screenplay_url text,
  payment_order_id text unique,
  payment_id text unique,
  payment_amount_paise integer,
  payment_tax_paise integer,
  payment_status text not null default 'PENDING'
    check (payment_status in ('PENDING','VERIFIED','FAILED','REFUNDED','UNVERIFIED')),
  curation_status text not null default 'PENDING'
    check (curation_status in ('PENDING','UNDER_REVIEW','APPROVED','REJECTED','INTRODUCED_TO_BUYERS')),
  admin_notes text,
  introduced_to_buyers_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_concept_submission_title_nonempty check (length(trim(working_title)) > 0),
  constraint bridge_concept_submission_logline_nonempty check (length(trim(logline)) >= 10),
  constraint bridge_concept_submission_synopsis_nonempty check (length(trim(synopsis)) >= 40),
  constraint bridge_concept_submission_org_scope check (
    (owner_account_type='studio' and owner_organization_id is not null)
    or (owner_account_type='independent_creator' and owner_organization_id is null)
  )
);
create index if not exists bridge_concept_submissions_owner_idx
  on public.bridge_concept_submissions(owner_user_id,created_at desc);
create index if not exists bridge_concept_submissions_org_idx
  on public.bridge_concept_submissions(owner_organization_id,created_at desc)
  where owner_organization_id is not null;
create index if not exists bridge_concept_submissions_curation_idx
  on public.bridge_concept_submissions(payment_status,curation_status,created_at)
  where payment_status='VERIFIED';
alter table public.bridge_concept_submissions enable row level security;
revoke all privileges on table public.bridge_concept_submissions from public,anon,authenticated;
grant select,insert,update,delete on public.bridge_concept_submissions to service_role;

-- Preserve the legacy submissions without treating them as paid or moving them
-- into the Finished Film title workflow. Admins must manually verify legacy fee
-- evidence before any row can be reviewed or introduced to buyers.
insert into public.bridge_concept_submissions (
  id,legacy_title_id,owner_user_id,owner_account_type,owner_organization_id,
  working_title,logline,synopsis,language,genre,estimated_budget_range,target_platforms,
  treatment_url,screenplay_url,payment_status,curation_status,admin_notes,created_at,updated_at
)
select c.id,t.id,t.owner_user_id,t.owner_account_type,t.owner_organization_id,
  t.name,coalesce(c.logline,''),coalesce(c.synopsis,''),coalesce(t.language,'Malayalam'),
  coalesce(c.genre,'{}'),c.estimated_budget_range,coalesce(c.target_platforms,'{}'),
  c.treatment_url,c.screenplay_url,'UNVERIFIED',c.curation_status,
  c.admin_notes,c.created_at,c.updated_at
from public.bridge_story_concept_submissions c
join public.bridge_titles t on t.id=c.title_id
where length(trim(coalesce(c.logline,'')))>=10
  and length(trim(coalesce(c.synopsis,'')))>=40
on conflict (id) do nothing;
