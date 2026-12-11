-- Ensure the deploy-time migrator and the Supabase migration replay share the
-- same server-only evidence ledger contract. Existing rows are preserved.
create table if not exists public.bridge_legal_evidence_reviews (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete cascade,
  source_kind text not null check (source_kind in ('creator_document','production_asset')),
  document_id text not null,
  decision text not null check (decision in ('ACCEPTED_AS_EVIDENCE','REQUEST_CHANGES','REJECTED_AS_EVIDENCE')),
  reason text not null check (length(trim(reason)) between 8 and 2000),
  reviewer_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  reviewed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  reviewer_role text not null default 'LEGAL'
);
alter table public.bridge_legal_evidence_reviews
  add column if not exists reviewer_role text not null default 'LEGAL';
create index if not exists bridge_legal_evidence_reviews_title_document_idx
  on public.bridge_legal_evidence_reviews(title_id,source_kind,document_id,reviewed_at desc);
alter table public.bridge_legal_evidence_reviews enable row level security;
revoke all on table public.bridge_legal_evidence_reviews from public, anon, authenticated;
grant select, insert on table public.bridge_legal_evidence_reviews to service_role;

-- The app's deploy-time migrator also needs the Production register table.
-- Keep its object path private; Legal UI reads metadata only.
create table if not exists public.bridge_production_assets (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on update restrict on delete restrict,
  category text not null check (category in ('raw_video','pilot_audio','stills','ad_reports','ad_logs','documents')),
  file_name text not null,
  file_path text not null,
  file_size bigint not null,
  content_type text,
  tags jsonb default '{}'::jsonb,
  uploaded_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bridge_production_assets_title_id_idx
  on public.bridge_production_assets(title_id);
alter table public.bridge_production_assets enable row level security;
revoke all on table public.bridge_production_assets from public, anon, authenticated;
grant all on table public.bridge_production_assets to service_role;

-- Restrict private evidence decisions to the appointed Legal Reviewer role.
-- This is an additive forward migration for environments where the original
-- evidence-review trigger has already been applied.
create or replace function public.bridge_enforce_legal_evidence_review_independence()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  reviewer_role text;
  reviewer_verified boolean;
  document_owner text;
  document_creator text;
  document_uploader text;
begin
  select internal_role, email_verified into reviewer_role, reviewer_verified
  from public.bridge_profiles
  where user_id = new.reviewer_user_id;

  if reviewer_role is distinct from 'legal_reviewer'
     or reviewer_verified is distinct from true
     or new.reviewer_role is distinct from 'LEGAL' then
    raise exception 'An appointed Legal Reviewer is required for evidence review'
      using errcode = '42501';
  end if;

  if new.source_kind = 'creator_document' then
    select owner_user_id, created_by
      into document_owner, document_creator
    from public.bridge_creator_documents
    where id = new.document_id
      and status = 'VERIFIED'
      and revoked_at is null;

    if document_owner is null or not exists (
      select 1 from public.bridge_title_document_links
      where title_id = new.title_id and document_id = new.document_id
    ) then
      raise exception 'Verified creator document must be linked to the reviewed title'
        using errcode = '23514';
    end if;

    if new.reviewer_user_id in (document_owner, document_creator) then
      raise exception 'Evidence submitter or owner cannot independently review their own document'
        using errcode = '42501';
    end if;
  elsif new.source_kind = 'production_asset' then
    select uploaded_by::text into document_uploader
    from public.bridge_production_assets
    where id::text = new.document_id
      and title_id = new.title_id
      and file_size > 0;

    if document_uploader is null then
      raise exception 'Production evidence asset must belong to the reviewed title and have a recorded uploader'
        using errcode = '23514';
    end if;

    if new.reviewer_user_id = document_uploader then
      raise exception 'Evidence uploader cannot independently review their own asset'
        using errcode = '42501';
    end if;
  else
    raise exception 'Unsupported legal evidence source kind'
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

revoke all on function public.bridge_enforce_legal_evidence_review_independence() from public, anon, authenticated;
grant execute on function public.bridge_enforce_legal_evidence_review_independence() to service_role;

drop trigger if exists bridge_legal_evidence_review_independence
  on public.bridge_legal_evidence_reviews;
create trigger bridge_legal_evidence_review_independence
before insert on public.bridge_legal_evidence_reviews
for each row execute function public.bridge_enforce_legal_evidence_review_independence();

create or replace function public.bridge_legal_evidence_reviews_append_only()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $function$
begin
  raise exception 'Legal evidence review records are append-only'
    using errcode = '23514';
end;
$function$;

drop trigger if exists bridge_legal_evidence_reviews_immutable
  on public.bridge_legal_evidence_reviews;
create trigger bridge_legal_evidence_reviews_immutable
before update or delete on public.bridge_legal_evidence_reviews
for each row execute function public.bridge_legal_evidence_reviews_append_only();

revoke all on function public.bridge_legal_evidence_reviews_append_only() from public, anon, authenticated;
grant execute on function public.bridge_legal_evidence_reviews_append_only() to service_role;
