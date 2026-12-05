-- Forward-only reconciliation for the existing Testing ledger (177 migrations).
-- Safe to apply after 20261205001401. Never resets or rewrites migration history.
-- Preserve all existing audit and relationship-event rows and append-only triggers.

-- Runtime schema drift: canonical Loop runtime requires a playback path.
alter table public.loop_titles
  add column if not exists playback_path text;

-- Authoritative submission identity. Historical rows remain NULL because the
-- original submitter/declaration version cannot be reconstructed reliably.
alter table public.bridge_title_submission_intake
  add column if not exists submitted_by text,
  add column if not exists declaration_version text;

create or replace function public.bridge_submission_intake_enforce_authority()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if tg_op = 'INSERT' then
    if nullif(pg_catalog.btrim(new.submitted_by), '') is null then
      raise exception 'submitted_by must be derived from the authenticated server actor'
        using errcode = '23514';
    end if;
    if nullif(pg_catalog.btrim(new.declaration_version), '') is null then
      raise exception 'declaration_version is required'
        using errcode = '23514';
    end if;
    new.submitted_at := pg_catalog.now();
    new.updated_at := new.submitted_at;
  else
    if new.submitted_at is distinct from old.submitted_at
      or new.submitted_by is distinct from old.submitted_by
      or new.declaration_version is distinct from old.declaration_version then
      raise exception 'submission authority metadata is immutable'
        using errcode = '55000';
    end if;
    new.updated_at := pg_catalog.clock_timestamp();
  end if;
  return new;
end;
$function$;

drop trigger if exists bridge_submission_intake_authority_guard
  on public.bridge_title_submission_intake;
create trigger bridge_submission_intake_authority_guard
before insert or update on public.bridge_title_submission_intake
for each row execute function public.bridge_submission_intake_enforce_authority();

-- Shared notifications remain server-only; clients cannot query or mutate rows.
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
  on public.bridge_notifications(recipient_user_id, created_at desc);
create index if not exists bridge_notifications_recipient_unread_idx
  on public.bridge_notifications(recipient_user_id, created_at desc)
  where read_at is null;
alter table public.bridge_notifications enable row level security;
revoke all on public.bridge_notifications from public, anon, authenticated;
grant select, insert, update, delete on public.bridge_notifications to postgres, service_role;
do $policy$
begin
  if not exists (
    select 1 from pg_catalog.pg_policy
    where polrelid = 'public.bridge_notifications'::regclass
      and polname = 'deny_browser_access'
  ) then
    create policy deny_browser_access on public.bridge_notifications
      for all to anon, authenticated using (false) with check (false);
  end if;
end;
$policy$;
comment on table public.bridge_notifications is
  'Recipient-scoped workflow notifications. Access only through authenticated Bridge server functions.';

-- Fail closed if pre-existing append-only controls are absent; do not replace
-- or disable the audit/event triggers as part of this schema reconciliation.
do $verify$
begin
  if not exists (
    select 1 from pg_catalog.pg_trigger t
    join pg_catalog.pg_class c on c.oid=t.tgrelid
    join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname='bridge_audit_logs'
      and t.tgname='bridge_audit_logs_append_only' and not t.tgisinternal
  ) then
    raise exception 'Required append-only bridge_audit_logs trigger is missing';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_trigger t
    join pg_catalog.pg_class c on c.oid=t.tgrelid
    join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname='bridge_title_relationship_events'
      and t.tgname='bridge_title_relationship_events_immutable_trg' and not t.tgisinternal
  ) then
    raise exception 'Required immutable title relationship event trigger is missing';
  end if;
end;
$verify$;
