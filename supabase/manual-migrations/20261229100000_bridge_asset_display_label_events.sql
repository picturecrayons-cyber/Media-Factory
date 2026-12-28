-- Super Admin display-label history for Bridge title assets.
-- This migration is intentionally manual-only in migration-registry-core.ts.
-- No asset rows, object keys, files, checksums or verification state are modified.
create table if not exists public.bridge_asset_display_label_events (
  id uuid primary key default gen_random_uuid(),
  event_order bigint generated always as identity unique,
  asset_id text not null references public.bridge_assets(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  previous_label text not null check (char_length(trim(previous_label)) between 1 and 80),
  display_label text not null check (char_length(trim(display_label)) between 1 and 80),
  changed_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now()
);

create index if not exists bridge_asset_display_label_events_asset_idx
  on public.bridge_asset_display_label_events (asset_id, event_order desc);

create index if not exists bridge_asset_display_label_events_title_idx
  on public.bridge_asset_display_label_events (title_id, event_order desc);

alter table public.bridge_asset_display_label_events enable row level security;
alter table public.bridge_asset_display_label_events force row level security;

revoke all on public.bridge_asset_display_label_events from public, anon, authenticated, service_role;
grant select, insert on public.bridge_asset_display_label_events to service_role;

drop policy if exists deny_browser_bridge_asset_display_label_events
  on public.bridge_asset_display_label_events;
create policy deny_browser_bridge_asset_display_label_events
  on public.bridge_asset_display_label_events for all to anon, authenticated
  using (false) with check (false);

comment on table public.bridge_asset_display_label_events is
  'Append-only Super Admin display-label history for Bridge title assets. Technical asset kind and stored object are unchanged.';
