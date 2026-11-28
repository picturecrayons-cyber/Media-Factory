-- Optional, auditable Creator/Studio service enquiries.
-- No checkout or pricing is activated by this migration.
create table if not exists public.bridge_service_enquiries (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  requester_user_id text not null,
  service_code text not null references public.bridge_service_catalog(code) on delete restrict,
  request_note text not null default '',
  status text not null default 'REQUESTED'
    check (status in ('REQUESTED','QUOTED','ACCEPTED','DECLINED','CANCELLED')),
  quote_id uuid references public.bridge_service_quotes(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bridge_service_enquiries_status_idx
  on public.bridge_service_enquiries(status, created_at desc);
create index if not exists bridge_service_enquiries_title_idx
  on public.bridge_service_enquiries(title_id, created_at desc);
alter table public.bridge_service_enquiries enable row level security;
alter table public.bridge_service_enquiries force row level security;
revoke all on table public.bridge_service_enquiries from anon, authenticated;
grant select, insert, update on table public.bridge_service_enquiries to service_role;
revoke delete on table public.bridge_service_enquiries from service_role;

create unique index if not exists bridge_service_enquiries_active_unique_idx
  on public.bridge_service_enquiries(title_id, requester_user_id, service_code)
  where status in ('REQUESTED','QUOTED');
