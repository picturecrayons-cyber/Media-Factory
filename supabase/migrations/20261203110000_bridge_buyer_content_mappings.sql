-- Additive internal Buyer Network mapping layer.
-- Mapping is a business-development relationship, never title access or a license.
create table if not exists public.bridge_buyer_content_mappings (
  id uuid primary key default gen_random_uuid(),
  buyer_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  content_category text not null check (content_category in ('FINISHED_FILM','STORY_CONCEPT')),
  title_id text references public.bridge_titles(id) on delete restrict,
  concept_submission_id uuid references public.bridge_story_concept_submissions(id) on delete restrict,
  mapping_state text not null default 'RESEARCH_MATCH'
    check (mapping_state in ('RESEARCH_MATCH','INTRODUCTION_PROPOSED','INTRODUCTION_APPROVED','DEAL_OPENED','DECLINED')),
  reason text not null check (length(trim(reason)) >= 8),
  evidence_url text,
  created_by text not null,
  updated_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_buyer_content_mapping_category_target check (
    (content_category='FINISHED_FILM' and title_id is not null and concept_submission_id is null)
    or
    (content_category='STORY_CONCEPT' and title_id is null and concept_submission_id is not null)
  )
);
create index if not exists bridge_buyer_content_mapping_buyer_idx
  on public.bridge_buyer_content_mappings(buyer_user_id,mapping_state,updated_at desc);
create index if not exists bridge_buyer_content_mapping_title_idx
  on public.bridge_buyer_content_mappings(title_id) where title_id is not null;
create index if not exists bridge_buyer_content_mapping_concept_idx
  on public.bridge_buyer_content_mappings(concept_submission_id) where concept_submission_id is not null;
alter table public.bridge_buyer_content_mappings enable row level security;
revoke all on public.bridge_buyer_content_mappings from anon,authenticated;
