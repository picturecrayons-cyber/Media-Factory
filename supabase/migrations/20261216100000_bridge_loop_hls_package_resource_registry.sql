-- HLS package resource registry for Bridge-authorized Loop delivery.
-- This is additive: it does not change bridge_assets pointers or authorize publication.
create table if not exists public.bridge_hls_package_resources (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete cascade,
  session_id uuid not null,
  resource_id text not null,
  resource_kind text not null,
  relative_path text not null,
  content_type text not null,
  is_entrypoint boolean not null default false,
  status text not null default 'READY',
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint bridge_hls_resource_id_check check (resource_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  constraint bridge_hls_resource_kind_check check (resource_kind in ('MANIFEST','SEGMENT')),
  constraint bridge_hls_resource_status_check check (status in ('READY','REVOKED','BLOCKED')),
  constraint bridge_hls_resource_content_type_check check (
    lower(split_part(content_type, ';', 1)) in (
      'application/vnd.apple.mpegurl',
      'application/x-mpegurl',
      'audio/mpegurl',
      'video/mp2t',
      'video/mp4',
      'application/octet-stream'
    )
  ),
  constraint bridge_hls_resource_entrypoint_check check (
    (is_entrypoint = true and resource_id = 'master' and resource_kind = 'MANIFEST')
    or (is_entrypoint = false and resource_id <> 'master')
  ),
  constraint bridge_hls_resource_session_path_fkey
    foreign key (session_id, relative_path)
    references public.bridge_dit_ingest_files(session_id, relative_path)
    on delete cascade,
  constraint bridge_hls_resource_title_resource_key unique (title_id, resource_id),
  constraint bridge_hls_resource_session_path_key unique (session_id, relative_path)
);

create unique index if not exists bridge_hls_one_ready_entrypoint_per_title
  on public.bridge_hls_package_resources(title_id)
  where is_entrypoint is true and status = 'READY';

create index if not exists bridge_hls_title_session_status_idx
  on public.bridge_hls_package_resources(title_id, session_id, status);

create or replace function public.bridge_validate_hls_package_resource()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $function$
declare
  session_title_id text;
  session_status text;
  resource_size bigint;
  resource_sha text;
begin
  select s.title_id, s.status, f.byte_size, f.sha256
    into session_title_id, session_status, resource_size, resource_sha
  from public.bridge_dit_ingest_sessions s
  join public.bridge_dit_ingest_files f
    on f.session_id = s.id and f.relative_path = new.relative_path
  where s.id = new.session_id;

  if session_title_id is distinct from new.title_id or session_status is distinct from 'SIGNED_OFF' then
    raise exception 'HLS resources must belong to the same title in a signed-off DIT ingest session';
  end if;
  if resource_size is null or resource_size <= 0 or resource_sha !~ '^[a-f0-9]{64}$' then
    raise exception 'HLS resource must reference a non-empty file with a verified SHA-256 manifest entry';
  end if;
  if new.resource_kind = 'MANIFEST'
     and lower(split_part(new.content_type, ';', 1)) not in ('application/vnd.apple.mpegurl','application/x-mpegurl','audio/mpegurl') then
    raise exception 'HLS manifests must use an approved MPEGURL content type';
  end if;
  if new.resource_kind = 'SEGMENT'
     and lower(split_part(new.content_type, ';', 1)) not in ('video/mp2t','video/mp4','application/octet-stream') then
    raise exception 'HLS segments must use an approved media content type';
  end if;
  return new;
end;
$function$;

drop trigger if exists bridge_validate_hls_package_resource on public.bridge_hls_package_resources;
create trigger bridge_validate_hls_package_resource
before insert or update on public.bridge_hls_package_resources
for each row execute function public.bridge_validate_hls_package_resource();

revoke all on function public.bridge_validate_hls_package_resource() from public, anon, authenticated;
grant execute on function public.bridge_validate_hls_package_resource() to service_role;

alter table public.bridge_hls_package_resources enable row level security;
revoke all on table public.bridge_hls_package_resources from public, anon, authenticated;
grant select, insert, update, delete on table public.bridge_hls_package_resources to service_role;

comment on table public.bridge_hls_package_resources is
  'Server-only registry mapping opaque HLS resource IDs to immutable DIT ingest manifest paths. No public client access.';
