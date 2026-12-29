-- Versioned HLS package registry. These are packaged/transcoded delivery objects,
-- not camera-card source files or bridge_assets master pointers.
create table if not exists public.bridge_hls_packages (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete cascade,
  package_version integer not null,
  status text not null default 'DRAFT',
  manifest_sha256 text,
  resource_count integer not null default 0,
  total_bytes bigint not null default 0,
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  ready_by text references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  ready_at timestamptz,
  revoked_at timestamptz,
  revoked_by text references public.bridge_profiles(user_id) on delete restrict,
  revocation_reason text,
  constraint bridge_hls_package_version_check check (package_version > 0),
  constraint bridge_hls_package_status_check check (status in ('DRAFT','READY','REVOKED')),
  constraint bridge_hls_package_manifest_check check (
    manifest_sha256 is null or manifest_sha256 ~ '^[a-f0-9]{64}$'
  ),
  constraint bridge_hls_package_totals_check check (resource_count >= 0 and total_bytes >= 0),
  constraint bridge_hls_package_ready_check check (
    status <> 'READY' or (ready_at is not null and ready_by is not null and manifest_sha256 is not null and resource_count > 0)
  ),
  constraint bridge_hls_package_revoked_check check (
    status <> 'REVOKED' or (revoked_at is not null and revoked_by is not null and length(trim(revocation_reason)) > 0)
  ),
  constraint bridge_hls_package_title_version_key unique (title_id, package_version),
  constraint bridge_hls_package_id_title_key unique (id, title_id)
);

create table if not exists public.bridge_hls_package_resources (
  id uuid primary key default gen_random_uuid(),
  package_id uuid not null references public.bridge_hls_packages(id) on delete cascade,
  title_id text not null references public.bridge_titles(id) on delete cascade,
  resource_id text not null,
  resource_kind text not null,
  relative_path text not null,
  content_type text not null,
  byte_size bigint not null,
  sha256 text not null,
  primary_bucket text,
  primary_object_key text,
  primary_etag text,
  primary_verified_at timestamptz,
  recovery_bucket text,
  recovery_object_key text,
  recovery_etag text,
  recovery_verified_at timestamptz,
  status text not null default 'UPLOAD_PENDING',
  is_entrypoint boolean not null default false,
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_hls_resource_id_check check (resource_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  constraint bridge_hls_resource_kind_check check (resource_kind in ('MANIFEST','SEGMENT')),
  constraint bridge_hls_resource_status_check check (status in ('UPLOAD_PENDING','VERIFIED','FAILED','REVOKED')),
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
  constraint bridge_hls_resource_size_check check (byte_size > 0),
  constraint bridge_hls_resource_sha_check check (sha256 ~ '^[a-f0-9]{64}$'),
  constraint bridge_hls_resource_entrypoint_check check (
    (is_entrypoint = true and resource_id = 'master' and resource_kind = 'MANIFEST')
    or (is_entrypoint = false and resource_id <> 'master')
  ),
  constraint bridge_hls_resource_verified_evidence_check check (
    status <> 'VERIFIED' or (
      primary_bucket is not null and length(trim(primary_bucket)) > 0
      and primary_object_key is not null and length(trim(primary_object_key)) > 0
      and primary_etag is not null and primary_verified_at is not null
      and recovery_bucket is not null and length(trim(recovery_bucket)) > 0
      and recovery_object_key is not null and length(trim(recovery_object_key)) > 0
      and recovery_etag is not null and recovery_verified_at is not null
      and primary_bucket <> recovery_bucket
    )
  ),
  constraint bridge_hls_resource_package_title_fkey
    foreign key (package_id, title_id)
    references public.bridge_hls_packages(id, title_id)
    on delete cascade,
  constraint bridge_hls_resource_package_id_key unique (package_id, resource_id),
  constraint bridge_hls_resource_package_path_key unique (package_id, relative_path)
);

create unique index if not exists bridge_hls_one_entrypoint_per_package
  on public.bridge_hls_package_resources(package_id) where is_entrypoint is true;
create unique index if not exists bridge_hls_resource_id_unique_per_title
  on public.bridge_hls_package_resources(title_id, resource_id) where resource_id <> 'master';
create index if not exists bridge_hls_package_resource_lookup_idx
  on public.bridge_hls_package_resources(title_id, resource_id, status);

create or replace function public.bridge_validate_hls_package_resource()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $function$
declare
  package_title_id text;
begin
  select title_id into package_title_id
  from public.bridge_hls_packages
  where id = new.package_id;
  if package_title_id is distinct from new.title_id then
    raise exception 'HLS package resource title must match its package title';
  end if;
  if new.status = 'VERIFIED' and (
    new.primary_bucket is null or new.primary_object_key is null or new.primary_etag is null
    or new.primary_verified_at is null or new.recovery_bucket is null
    or new.recovery_object_key is null or new.recovery_etag is null
    or new.recovery_verified_at is null or new.primary_bucket = new.recovery_bucket
  ) then
    raise exception 'HLS resource cannot be VERIFIED without distinct Primary and Recovery object read-back evidence';
  end if;
  return new;
end;
$function$;

drop trigger if exists bridge_validate_hls_package_resource on public.bridge_hls_package_resources;
create trigger bridge_validate_hls_package_resource
before insert or update on public.bridge_hls_package_resources
for each row execute function public.bridge_validate_hls_package_resource();

create or replace function public.bridge_validate_hls_package_ready()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $function$
declare
  resource_total integer;
  entrypoint_total integer;
  verified_total integer;
  byte_total bigint;
begin
  if new.status <> 'READY' then
    return new;
  end if;
  select count(*)::integer,
         count(*) filter (where is_entrypoint)::integer,
         count(*) filter (where status = 'VERIFIED')::integer,
         coalesce(sum(byte_size), 0)::bigint
    into resource_total, entrypoint_total, verified_total, byte_total
  from public.bridge_hls_package_resources
  where package_id = new.id;
  if resource_total = 0 or resource_total <> verified_total or entrypoint_total <> 1
     or new.resource_count <> resource_total or new.total_bytes <> byte_total
     or new.manifest_sha256 is null or new.ready_by is null or new.ready_at is null then
    raise exception 'HLS package cannot become READY until all resources and one entrypoint have verified Primary/Recovery evidence';
  end if;
  return new;
end;
$function$;

drop trigger if exists bridge_validate_hls_package_ready on public.bridge_hls_packages;
create trigger bridge_validate_hls_package_ready
before insert or update on public.bridge_hls_packages
for each row execute function public.bridge_validate_hls_package_ready();

revoke all on function public.bridge_validate_hls_package_resource() from public, anon, authenticated;
grant execute on function public.bridge_validate_hls_package_resource() to service_role;
revoke all on function public.bridge_validate_hls_package_ready() from public, anon, authenticated;
grant execute on function public.bridge_validate_hls_package_ready() to service_role;

alter table public.bridge_hls_packages enable row level security;
alter table public.bridge_hls_package_resources enable row level security;
revoke all on table public.bridge_hls_packages from public, anon, authenticated;
revoke all on table public.bridge_hls_package_resources from public, anon, authenticated;
grant select, insert, update, delete on table public.bridge_hls_packages to service_role;
grant select, insert, update, delete on table public.bridge_hls_package_resources to service_role;

comment on table public.bridge_hls_packages is
  'Versioned HLS delivery packages; separate from camera-card DIT source ingest and existing title master pointers.';
comment on table public.bridge_hls_package_resources is
  'Opaque HLS manifest/segment resource IDs with per-object Primary and Recovery OCI read-back evidence. Server-only.';


-- READY package versions and their object mappings are immutable. New deliveries
-- receive a new package version; an in-flight token must never resolve to mutated
-- object keys or a different manifest under the same resource ID.
create or replace function public.bridge_guard_hls_package_immutability()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $function$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'DRAFT' then
      raise exception 'READY or REVOKED HLS packages are immutable';
    end if;
    return old;
  end if;

  if old.status = 'REVOKED' then
    raise exception 'REVOKED HLS packages are immutable';
  end if;

  if old.status = 'READY' then
    -- The only permitted READY-package update is an auditable one-way revocation.
    -- All package identity, manifest, totals and readiness evidence stay unchanged.
    if new.status <> 'REVOKED'
       or new.id is distinct from old.id
       or new.title_id is distinct from old.title_id
       or new.package_version is distinct from old.package_version
       or new.manifest_sha256 is distinct from old.manifest_sha256
       or new.resource_count is distinct from old.resource_count
       or new.total_bytes is distinct from old.total_bytes
       or new.created_by is distinct from old.created_by
       or new.ready_by is distinct from old.ready_by
       or new.created_at is distinct from old.created_at
       or new.ready_at is distinct from old.ready_at
       or new.revoked_at is null
       or new.revoked_by is null
       or new.revocation_reason is null
       or length(trim(new.revocation_reason)) = 0 then
      raise exception 'READY HLS packages permit only an audited READY to REVOKED transition';
    end if;
    return new;
  end if;

  if old.status <> 'DRAFT' then
    raise exception 'Only DRAFT HLS packages can be edited';
  end if;

  if new.status = 'REVOKED' then
    raise exception 'A DRAFT HLS package cannot be revoked';
  end if;
  return new;
end;
$function$;

create or replace function public.bridge_guard_hls_resource_immutability()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $function$
declare
  current_status text;
  target_package_id uuid;
begin
  target_package_id := case when tg_op = 'DELETE' then old.package_id else new.package_id end;
  select status into current_status
  from public.bridge_hls_packages where id = target_package_id;
  if current_status is distinct from 'DRAFT' then
    raise exception 'HLS resources can only be changed while their package is DRAFT';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$function$;

drop trigger if exists bridge_guard_hls_package_immutability on public.bridge_hls_packages;
create trigger bridge_guard_hls_package_immutability
before update or delete on public.bridge_hls_packages
for each row execute function public.bridge_guard_hls_package_immutability();

drop trigger if exists bridge_guard_hls_resource_immutability on public.bridge_hls_package_resources;
create trigger bridge_guard_hls_resource_immutability
before insert or update or delete on public.bridge_hls_package_resources
for each row execute function public.bridge_guard_hls_resource_immutability();

revoke all on function public.bridge_guard_hls_package_immutability() from public, anon, authenticated;
grant execute on function public.bridge_guard_hls_package_immutability() to service_role;
revoke all on function public.bridge_guard_hls_resource_immutability() from public, anon, authenticated;
grant execute on function public.bridge_guard_hls_resource_immutability() to service_role;
