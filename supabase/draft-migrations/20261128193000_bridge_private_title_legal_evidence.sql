-- Private legal evidence for canonical Bridge titles.
-- Documents are stored in a dedicated OCI prefix and never registered as buyer assets.
create table if not exists public.bridge_title_legal_evidence (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on update restrict on delete restrict,
  rights_grant_id uuid references public.bridge_rights_grants(id) on update restrict on delete restrict,
  evidence_type text not null check (evidence_type in ('DISTRIBUTION_AGREEMENT','CHAIN_OF_TITLE','AUTHORIZATION_LETTER','RIGHTS_AGREEMENT','OTHER')),
  file_name text not null,
  content_type text not null check (content_type in ('application/pdf','image/jpeg','image/png')),
  byte_size bigint not null check (byte_size > 0 and byte_size <= 41943040),
  object_key text not null unique,
  object_etag text,
  upload_status text not null default 'PENDING_UPLOAD' check (upload_status in ('PENDING_UPLOAD','VERIFIED')),
  review_status text not null default 'PENDING_REVIEW' check (review_status in ('PENDING_REVIEW','ACCEPTED','REJECTED')),
  uploaded_by text not null,
  verified_at timestamptz,
  reviewed_by text,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bridge_title_legal_evidence_title_idx
  on public.bridge_title_legal_evidence(title_id, created_at desc);
create index if not exists bridge_title_legal_evidence_review_idx
  on public.bridge_title_legal_evidence(title_id, evidence_type, review_status);
create table if not exists public.bridge_title_legal_evidence_events (
  id uuid primary key default gen_random_uuid(),
  evidence_id uuid not null references public.bridge_title_legal_evidence(id) on update restrict on delete restrict,
  title_id text not null references public.bridge_titles(id) on update restrict on delete restrict,
  actor_user_id text not null,
  action text not null check (action in ('UPLOAD_REQUESTED','UPLOAD_VERIFIED','DOCUMENT_ACCEPTED','DOCUMENT_REJECTED','DOCUMENT_DOWNLOADED')),
  note text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists bridge_title_legal_evidence_events_title_idx
  on public.bridge_title_legal_evidence_events(title_id, created_at);
alter table public.bridge_title_legal_evidence enable row level security;
alter table public.bridge_title_legal_evidence_events enable row level security;
revoke all on table public.bridge_title_legal_evidence from public, anon, authenticated;
revoke all on table public.bridge_title_legal_evidence_events from public, anon, authenticated;
grant select, insert, update on table public.bridge_title_legal_evidence to service_role;
grant select, insert on table public.bridge_title_legal_evidence_events to service_role;
comment on table public.bridge_title_legal_evidence is
  'Private title legal evidence references; excluded from bridge_assets, buyer DTOs and Loop publication.';
comment on table public.bridge_title_legal_evidence_events is
  'Append-only audit events for private legal evidence access and review.';
