-- HLS public playback depends on verified OCI Primary media, not the optional Recovery Vault.
-- Recovery remains a separate resilience control and is never a Loop publication gate.

alter table public.bridge_hls_package_resources
  drop constraint if exists bridge_hls_resource_verified_evidence_check;

alter table public.bridge_hls_package_resources
  add constraint bridge_hls_resource_verified_evidence_check check (
    status <> 'VERIFIED' or (
      primary_bucket is not null and length(trim(primary_bucket)) > 0
      and primary_object_key is not null and length(trim(primary_object_key)) > 0
      and primary_etag is not null and primary_verified_at is not null
      and (
        (recovery_bucket is null and recovery_object_key is null
          and recovery_etag is null and recovery_verified_at is null)
        or
        (recovery_bucket is not null and length(trim(recovery_bucket)) > 0
          and recovery_object_key is not null and length(trim(recovery_object_key)) > 0
          and recovery_etag is not null and recovery_verified_at is not null
          and primary_bucket <> recovery_bucket)
      )
    )
  );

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
    new.primary_bucket is null or new.primary_object_key is null
    or new.primary_etag is null or new.primary_verified_at is null
  ) then
    raise exception 'HLS resource cannot be VERIFIED without OCI Primary object read-back evidence';
  end if;
  if new.recovery_bucket is not null and (
    new.recovery_object_key is null or new.recovery_etag is null
    or new.recovery_verified_at is null or new.primary_bucket = new.recovery_bucket
  ) then
    raise exception 'Optional HLS Recovery evidence must be complete and use a bucket distinct from Primary';
  end if;
  return new;
end;
$function$;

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
    raise exception 'HLS package cannot become READY until all resources and one entrypoint have verified OCI Primary evidence';
  end if;
  return new;
end;
$function$;

comment on table public.bridge_hls_package_resources is
  'Opaque HLS manifest/segment resource IDs with mandatory OCI Primary and optional separately verified Recovery evidence. Server-only.';

revoke all on function public.bridge_validate_hls_package_resource() from public, anon, authenticated;
grant execute on function public.bridge_validate_hls_package_resource() to service_role;
revoke all on function public.bridge_validate_hls_package_ready() from public, anon, authenticated;
grant execute on function public.bridge_validate_hls_package_ready() to service_role;
