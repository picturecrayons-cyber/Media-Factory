-- Separate human evidence decisions from title-level legal clearance and licensing.
-- The Bridge server service role owns writes; no client grants are added.
create table if not exists public.bridge_legal_evidence_reviews (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete cascade,
  source_kind text not null check (source_kind in ('creator_document','production_asset')),
  document_id text not null,
  decision text not null check (decision in ('ACCEPTED_AS_EVIDENCE','REQUEST_CHANGES','REJECTED_AS_EVIDENCE')),
  reason text not null check (length(trim(reason)) between 8 and 2000),
  reviewer_user_id text not null,
  reviewed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists bridge_legal_evidence_reviews_title_idx
  on public.bridge_legal_evidence_reviews(title_id, reviewed_at desc);
create index if not exists bridge_legal_evidence_reviews_document_idx
  on public.bridge_legal_evidence_reviews(title_id, source_kind, document_id, reviewed_at desc);
alter table public.bridge_legal_evidence_reviews enable row level security;
