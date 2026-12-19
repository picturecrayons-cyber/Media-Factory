-- Agreement draft + owner e-signature flow.
-- Super Admin prepares a Loop TVOD licence draft per title, sends it to the
-- registered owner, owner signs (typed name + confirmation + audit) or
-- requests changes. Signing stores the executed copy and auto-creates the
-- DRAFT rights grant; legal approval remains a separate explicit action.
-- Idempotent; not applied to production by this PR.

create table if not exists public.bridge_agreement_drafts (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  owner_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  status text not null default 'DRAFT'
    check (status in ('DRAFT','SENT','CHANGES_REQUESTED','SIGNED','SUPERSEDED')),
  agreement_version text not null,
  terms jsonb not null,
  agreement_text text not null,
  agreement_text_sha256 text not null,
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  sent_at timestamptz,
  change_note text,
  signed_name text,
  signed_at timestamptz,
  signed_ip text,
  document_id text,
  rights_grant_id uuid,
  license_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_agreement_drafts_signed_check
    check (status <> 'SIGNED' or (signed_name is not null and signed_at is not null))
);

create index if not exists bridge_agreement_drafts_title_idx
  on public.bridge_agreement_drafts(title_id, created_at desc);
create index if not exists bridge_agreement_drafts_owner_idx
  on public.bridge_agreement_drafts(owner_user_id, status);

alter table public.bridge_agreement_drafts enable row level security;
revoke all on public.bridge_agreement_drafts from public, anon, authenticated;
grant select, insert, update on public.bridge_agreement_drafts to service_role;
drop policy if exists bridge_agreement_drafts_deny_browser on public.bridge_agreement_drafts;
create policy bridge_agreement_drafts_deny_browser
  on public.bridge_agreement_drafts for all to anon, authenticated
  using (false) with check (false);
