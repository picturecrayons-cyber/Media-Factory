-- Bridge Master Agreement versioning and immutable acceptance evidence.
-- Safe by default: enforcement remains disabled until a counsel-approved version is activated.
create table if not exists public.bridge_master_agreements (
  id uuid primary key default gen_random_uuid(),
  agreement_key text not null,
  version text not null,
  title text not null,
  content_markdown text not null,
  content_sha256 text not null check (content_sha256 ~ '^[a-f0-9]{64}$'),
  status text not null default 'DRAFT' check (status in ('DRAFT','ACTIVE','RETIRED')),
  effective_at timestamptz,
  created_at timestamptz not null default now(),
  created_by text,
  unique (agreement_key, version)
);

create unique index if not exists bridge_master_agreements_one_active
  on public.bridge_master_agreements (agreement_key)
  where status = 'ACTIVE';

create table if not exists public.bridge_master_agreement_acceptances (
  id bigserial primary key,
  agreement_id uuid not null references public.bridge_master_agreements(id),
  agreement_key text not null,
  agreement_version text not null,
  content_sha256 text not null check (content_sha256 ~ '^[a-f0-9]{64}$'),
  bridge_user_id text not null,
  actor_email text not null,
  accepted_at timestamptz not null default now(),
  acceptance_method text not null default 'explicit_checkbox_and_button',
  request_id text,
  unique (bridge_user_id, agreement_key, agreement_version)
);

create index if not exists bridge_master_agreement_acceptances_user_idx
  on public.bridge_master_agreement_acceptances (bridge_user_id, agreement_key, accepted_at desc);

create table if not exists public.bridge_master_agreement_settings (
  agreement_key text primary key,
  enforcement_enabled boolean not null default false,
  active_version text,
  updated_at timestamptz not null default now(),
  updated_by text
);

insert into public.bridge_master_agreement_settings (agreement_key, enforcement_enabled, active_version)
values ('bridge-master', false, null)
on conflict (agreement_key) do nothing;

alter table public.bridge_master_agreements enable row level security;
alter table public.bridge_master_agreement_acceptances enable row level security;
alter table public.bridge_master_agreement_settings enable row level security;

-- All access is through authenticated, server-side Bridge handlers using the
-- canonical database connection. No browser role may read or mutate evidence.
revoke all on public.bridge_master_agreements from public, anon, authenticated;
revoke all on public.bridge_master_agreement_acceptances from public, anon, authenticated;
revoke all on public.bridge_master_agreement_settings from public, anon, authenticated;
revoke all on sequence public.bridge_master_agreement_acceptances_id_seq from public, anon, authenticated;
