-- Bridge-owned Loop Home editorial presentation settings.
-- This is independent of title rights/publication state and contains no title media or evidence.
create table if not exists public.bridge_loop_home_editorial (
  config_key text primary key check (config_key = 'home'),
  config jsonb not null default '{"version":1,"hero":[],"shelves":[]}'::jsonb,
  updated_by uuid not null,
  updated_at timestamptz not null default now(),
  constraint bridge_loop_home_editorial_config_object check (jsonb_typeof(config) = 'object')
);
alter table public.bridge_loop_home_editorial enable row level security;
revoke all on table public.bridge_loop_home_editorial from anon, authenticated;
