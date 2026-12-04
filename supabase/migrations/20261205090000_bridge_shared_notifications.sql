-- Shared, recipient-scoped notifications for all Bridge workspaces.
-- Source migration for Preview/Testing. Do not apply to Production as part of this PR.
create table if not exists public.bridge_notifications (
  id uuid primary key default gen_random_uuid(),
  event_key text not null unique,
  recipient_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  category text not null check (category in ('service','submission','legal','licensing','finance','investment','delivery','account')),
  title text not null check (length(title) between 1 and 160),
  message text not null check (length(message) between 1 and 2000),
  target_path text not null check (target_path like '/%'),
  source_type text not null check (length(source_type) between 1 and 80),
  source_id text not null check (length(source_id) between 1 and 160),
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists bridge_notifications_recipient_created_idx
  on public.bridge_notifications(recipient_user_id,created_at desc);
create index if not exists bridge_notifications_recipient_unread_idx
  on public.bridge_notifications(recipient_user_id,created_at desc) where read_at is null;
alter table public.bridge_notifications enable row level security;
revoke all on public.bridge_notifications from public,anon,authenticated;
grant select,insert,update,delete on public.bridge_notifications to postgres,service_role;
do $$
begin
  if not exists (select 1 from pg_policy where polrelid='public.bridge_notifications'::regclass and polname='deny_browser_access') then
    create policy deny_browser_access on public.bridge_notifications for all to anon,authenticated using(false) with check(false);
  end if;
end $$;
comment on table public.bridge_notifications is
  'Recipient-scoped in-app workflow notifications. Access only through authenticated Bridge server functions.';
