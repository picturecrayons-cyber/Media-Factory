-- StreamVista paid processing worker lifecycle.
-- Forward-only extension of the verified Testing queue. Does not alter payment capture/refund routines.
-- Apply only to the isolated Testing project after exact-head CI.

alter table public.streamvista_processing_jobs
  add column if not exists worker_id text,
  add column if not exists lease_token uuid,
  add column if not exists lease_expires_at timestamptz,
  add column if not exists heartbeat_at timestamptz,
  add column if not exists next_attempt_at timestamptz not null default now(),
  add column if not exists max_attempts integer not null default 3,
  add column if not exists last_error_code text,
  add column if not exists last_error_message text,
  add column if not exists started_at timestamptz,
  add column if not exists completed_at timestamptz,
  add column if not exists output_storage_path text,
  add column if not exists output_byte_size bigint,
  add column if not exists output_sha256 text,
  add column if not exists output_content_type text,
  add column if not exists output_probe jsonb,
  add column if not exists rendition_profile text,
  add column if not exists progress_percent integer not null default 0;

alter table public.streamvista_processing_jobs
  drop constraint if exists streamvista_processing_jobs_status_check;
alter table public.streamvista_processing_jobs
  add constraint streamvista_processing_jobs_status_check
    check (status = any (array['queued','processing','verifying','retry_wait','completed','failed','cancelled'])),
  add constraint streamvista_processing_jobs_attempts_bounds
    check (attempt_count >= 0 and max_attempts between 1 and 10),
  add constraint streamvista_processing_jobs_progress_bounds
    check (progress_percent between 0 and 100),
  add constraint streamvista_processing_jobs_output_integrity
    check (
      (output_storage_path is null and output_byte_size is null and output_sha256 is null)
      or (output_storage_path is not null and output_byte_size > 0 and output_sha256 ~ '^[a-f0-9]{64}$')
    );

create index if not exists streamvista_processing_jobs_claim_idx
  on public.streamvista_processing_jobs(next_attempt_at, created_at)
  where status in ('queued','retry_wait');
create index if not exists streamvista_processing_jobs_expired_lease_idx
  on public.streamvista_processing_jobs(lease_expires_at)
  where status in ('processing','verifying');

create table if not exists public.streamvista_processing_attempts (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.streamvista_processing_jobs(id) on delete restrict,
  attempt_number integer not null check (attempt_number > 0),
  worker_id text not null,
  phase text not null check (phase in ('claimed','input_verification','encoding','uploading','output_verification','completed','retry','failed','cancelled')),
  outcome text check (outcome in ('running','succeeded','retryable_failure','permanent_failure','cancelled')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  duration_ms bigint check (duration_ms is null or duration_ms >= 0),
  error_code text,
  error_message text,
  metadata jsonb not null default '{}'::jsonb,
  unique(job_id, attempt_number, phase)
);
create index if not exists streamvista_processing_attempts_job_idx
  on public.streamvista_processing_attempts(job_id, started_at desc);

alter table public.streamvista_processing_jobs enable row level security;
alter table public.streamvista_processing_attempts enable row level security;
revoke all on public.streamvista_processing_jobs, public.streamvista_processing_attempts from anon, authenticated;
revoke all on public.streamvista_processing_jobs, public.streamvista_processing_attempts from public;

create or replace function public.claim_streamvista_processing_job(
  p_worker_id text, p_lease_seconds integer default 300
)
returns table(
  job_id uuid, lease_token uuid, attempt_count integer, service_order_id uuid,
  entitlement_id uuid, owner_user_id uuid, project_id uuid, service_id text,
  quantity integer, input_asset_id uuid, input_storage_path text,
  input_file_name text, input_content_type text, input_byte_size bigint,
  input_sha256 text, rendition_profile text
)
language plpgsql security definer set search_path to 'pg_catalog','public'
as $$
declare
  v_job public.streamvista_processing_jobs%rowtype;
  v_asset public.streamvista_project_assets%rowtype;
begin
  if p_worker_id is null or length(trim(p_worker_id)) not between 3 and 120
     or p_lease_seconds not between 60 and 1800 then
    raise exception 'invalid worker lease request' using errcode='22023';
  end if;

  -- Expired jobs which used all attempts fail closed instead of remaining stuck forever.
  update public.streamvista_processing_jobs j
     set status='failed', lease_token=null, lease_expires_at=null, worker_id=null,
         last_error_code='MAX_ATTEMPTS_EXHAUSTED',
         last_error_message='Worker lease expired after maximum attempts.',
         updated_at=now()
   where j.status in ('queued','retry_wait','processing','verifying')
     and j.attempt_count >= j.max_attempts
     and (j.status in ('queued','retry_wait') or j.lease_expires_at < now());

  update public.streamvista_service_orders o
     set processing_status='failed',updated_at=now()
   where o.payment_status='paid'
     and o.id in (
       select j.service_order_id from public.streamvista_processing_jobs j
        where j.status='failed' and j.last_error_code='MAX_ATTEMPTS_EXHAUSTED'
     )
     and o.processing_status not in ('approved','delivered');

  select j.* into v_job
    from public.streamvista_processing_jobs j
    join public.streamvista_processing_entitlements e
      on e.id=j.entitlement_id and e.owner_user_id=j.owner_user_id and e.project_id=j.project_id
    join public.streamvista_service_orders o
      on o.id=j.service_order_id and o.owner_user_id=j.owner_user_id and o.project_id=j.project_id
   where e.status='active' and e.revoked_at is null
     and o.payment_status='paid' and o.order_status='confirmed'
     and (
       (j.status in ('queued','retry_wait') and j.next_attempt_at <= now())
       or (j.status in ('processing','verifying') and j.lease_expires_at < now())
     )
     and j.attempt_count < j.max_attempts
   order by j.next_attempt_at, j.created_at
   limit 1
   for update of j skip locked;

  if not found then return; end if;

  select a.* into v_asset
    from public.streamvista_project_assets a
   where a.project_id=v_job.project_id and a.order_id=v_job.service_order_id
     and a.owner_user_id=v_job.owner_user_id and a.upload_status='verified'
     and a.asset_role='source' and a.upload_status='available' and a.byte_size>0
     and a.sha256 ~ '^[a-fA-F0-9]{64}$'
     and a.content_type like 'video/%'
   order by a.created_at desc limit 1;

  if not found then
    update public.streamvista_processing_jobs
       set status='failed',last_error_code='VERIFIED_SOURCE_NOT_FOUND',
           last_error_message='No verified video source with SHA-256 is linked to this paid order.',
           lease_token=null,lease_expires_at=null,worker_id=null,updated_at=now()
     where id=v_job.id;
    insert into public.streamvista_processing_attempts(
      job_id,attempt_number,worker_id,phase,outcome,finished_at,error_code,error_message
    ) values (
      v_job.id,v_job.attempt_count+1,trim(p_worker_id),'failed','permanent_failure',now(),
      'VERIFIED_SOURCE_NOT_FOUND','No verified video source linked to paid order.'
    );
    update public.streamvista_service_orders
       set processing_status='failed',updated_at=now()
     where id=v_job.service_order_id and payment_status='paid';
    return;
  end if;

  if v_job.status in ('processing','verifying') then
    update public.streamvista_processing_attempts
       set phase='retry',outcome='retryable_failure',finished_at=now(),
           error_code='WORKER_LEASE_EXPIRED',error_message='Worker lease expired; job reclaimed.',
           duration_ms=(extract(epoch from (now()-started_at))*1000)::bigint
     where job_id=v_job.id and attempt_number=v_job.attempt_count and phase='claimed';
  end if;

  update public.streamvista_processing_jobs j
     set status='processing', worker_id=trim(p_worker_id),
         lease_token=gen_random_uuid(),
         lease_expires_at=now()+make_interval(secs=>p_lease_seconds),
         heartbeat_at=now(), started_at=coalesce(j.started_at,now()),
         attempt_count=j.attempt_count+1, progress_percent=0, updated_at=now()
   where j.id=v_job.id
  returning j.* into v_job;

  insert into public.streamvista_processing_attempts(job_id,attempt_number,worker_id,phase,outcome)
  values(v_job.id,v_job.attempt_count,trim(p_worker_id),'claimed','running');

  update public.streamvista_service_orders
     set processing_status='processing',updated_at=now()
   where id=v_job.service_order_id and payment_status='paid' and order_status='confirmed';

  return query
  select v_job.id,v_job.lease_token,v_job.attempt_count,v_job.service_order_id,
         v_job.entitlement_id,v_job.owner_user_id,v_job.project_id,v_job.service_id,
         v_job.quantity,v_asset.id,v_asset.storage_path,v_asset.file_name,
         v_asset.content_type,v_asset.byte_size,v_asset.sha256,
         coalesce(v_job.rendition_profile,'loop-1080p-h264');
end;
$$;

create or replace function public.heartbeat_streamvista_processing_job(
  p_job_id uuid,p_lease_token uuid,p_progress_percent integer default null,p_lease_seconds integer default 300
) returns boolean
language plpgsql security definer set search_path to 'pg_catalog','public'
as $$
declare v_job public.streamvista_processing_jobs%rowtype; v_count integer;
begin
  if (p_progress_percent is not null and p_progress_percent not between 0 and 99)
     or p_lease_seconds not between 60 and 1800 then
    raise exception 'invalid heartbeat values' using errcode='22023';
  end if;

  select j.* into v_job
    from public.streamvista_processing_jobs j
   where j.id=p_job_id and j.lease_token=p_lease_token
     and j.status in ('processing','verifying')
   for update;
  if not found then return false; end if;

  if not exists(
    select 1
      from public.streamvista_processing_entitlements e
      join public.streamvista_service_orders o
        on o.id=e.service_order_id and o.owner_user_id=e.owner_user_id and o.project_id=e.project_id
     where e.id=v_job.entitlement_id and e.owner_user_id=v_job.owner_user_id
       and e.project_id=v_job.project_id and e.status='active'
       and e.revoked_at is null and o.payment_status='paid' and o.order_status='confirmed'
  ) then
    update public.streamvista_processing_jobs
       set status='cancelled',lease_token=null,lease_expires_at=null,worker_id=null,
           last_error_code='ENTITLEMENT_REVOKED',last_error_message='Payment or processing entitlement is no longer active.',
           updated_at=now()
     where id=p_job_id and lease_token=p_lease_token;
    update public.streamvista_processing_attempts
       set phase='cancelled',outcome='cancelled',finished_at=now(),
           error_code='ENTITLEMENT_REVOKED',error_message='Payment or processing entitlement is no longer active.'
     where job_id=p_job_id and attempt_number=v_job.attempt_count and phase='claimed';
    update public.streamvista_service_orders
       set processing_status='failed',updated_at=now()
     where id=v_job.service_order_id and processing_status not in ('approved','delivered');
    return false;
  end if;

  update public.streamvista_processing_jobs j
     set heartbeat_at=now(),lease_expires_at=now()+make_interval(secs=>p_lease_seconds),
         progress_percent=coalesce(p_progress_percent,j.progress_percent),updated_at=now()
   where j.id=p_job_id and j.lease_token=p_lease_token;
  get diagnostics v_count=row_count;
  return v_count=1;
end;
$$;

create or replace function public.set_streamvista_processing_verifying(
  p_job_id uuid,p_lease_token uuid
) returns boolean
language plpgsql security definer set search_path to 'pg_catalog','public'
as $$
declare v_count integer;
begin
  update public.streamvista_processing_jobs j
     set status='verifying',progress_percent=95,heartbeat_at=now(),updated_at=now()
   where j.id=p_job_id and j.lease_token=p_lease_token and j.status='processing'
     and exists(
       select 1 from public.streamvista_processing_entitlements e
       join public.streamvista_service_orders o on o.id=e.service_order_id
       where e.id=j.entitlement_id and e.owner_user_id=j.owner_user_id and e.project_id=j.project_id
         and e.status='active' and e.revoked_at is null
         and o.owner_user_id=j.owner_user_id and o.project_id=j.project_id
         and o.payment_status='paid' and o.order_status='confirmed'
     );
  get diagnostics v_count=row_count;
  return v_count=1;
end;
$$;

create or replace function public.complete_streamvista_processing_job(
  p_job_id uuid,p_lease_token uuid,p_output_storage_path text,p_output_byte_size bigint,
  p_output_sha256 text,p_output_content_type text,p_output_probe jsonb,p_rendition_profile text
) returns boolean
language plpgsql security definer set search_path to 'pg_catalog','public'
as $$
declare v_job public.streamvista_processing_jobs%rowtype; v_count integer;
begin
  if p_output_storage_path is null or p_output_byte_size is null or p_output_byte_size<=0
     or p_output_sha256 is null or p_output_sha256 !~ '^[a-f0-9]{64}
     or p_output_storage_path !~ '^streamvista-testing/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/[^/]+\.mp4$'
     or not coalesce((p_output_probe->'streams') @> '[{"codec_type":"video"}]'::jsonb,false) then
    raise exception 'invalid verified processing output' using errcode='22023';
  end if;

  select j.* into v_job
    from public.streamvista_processing_jobs j
   where j.id=p_job_id and j.lease_token=p_lease_token and j.status='verifying'
   for update;
  if not found then return false; end if;

  if p_output_storage_path is distinct from format(
       'streamvista-testing/%s/%s/%s/%s-%s.mp4',
       v_job.owner_user_id::text,v_job.project_id::text,v_job.id::text,v_job.attempt_count::text,p_rendition_profile
     ) then
    raise exception 'output key does not match claimed job' using errcode='22023';
  end if;

  if not exists(
    select 1 from public.streamvista_processing_entitlements e
    join public.streamvista_service_orders o on o.id=e.service_order_id
    where e.id=v_job.entitlement_id and e.owner_user_id=v_job.owner_user_id
      and e.project_id=v_job.project_id and e.status='active'
      and e.revoked_at is null and o.owner_user_id=v_job.owner_user_id
      and o.project_id=v_job.project_id and o.payment_status='paid' and o.order_status='confirmed'
  ) then
    update public.streamvista_processing_jobs
       set status='cancelled',lease_token=null,lease_expires_at=null,worker_id=null,
           last_error_code='ENTITLEMENT_REVOKED',updated_at=now()
     where id=p_job_id;
    update public.streamvista_service_orders
       set processing_status='failed',updated_at=now()
     where id=v_job.service_order_id and processing_status not in ('approved','delivered');
    return false;
  end if;

  update public.streamvista_processing_jobs
     set status='completed',output_storage_path=p_output_storage_path,
         output_byte_size=p_output_byte_size,output_sha256=lower(p_output_sha256),
         output_content_type=p_output_content_type,output_probe=p_output_probe,
         rendition_profile=p_rendition_profile,progress_percent=100,completed_at=now(),
         lease_token=null,lease_expires_at=null,worker_id=null,updated_at=now()
   where id=p_job_id and lease_token=p_lease_token;
  get diagnostics v_count=row_count;
  if v_count=1 then
    update public.streamvista_service_orders
       set processing_status='human_review',updated_at=now()
     where id=v_job.service_order_id and payment_status='paid' and order_status='confirmed';
    update public.streamvista_processing_attempts
       set phase='completed',outcome='succeeded',finished_at=now(),
           duration_ms=(extract(epoch from (now()-started_at))*1000)::bigint
     where job_id=p_job_id and attempt_number=v_job.attempt_count and phase='claimed';
  end if;
  return v_count=1;
end;
$$;

create or replace function public.retry_streamvista_processing_job(
  p_job_id uuid,p_lease_token uuid,p_error_code text,p_error_message text
) returns boolean
language plpgsql security definer set search_path to 'pg_catalog','public'
as $$
declare v_job public.streamvista_processing_jobs%rowtype; v_count integer; v_delay integer;
begin
  select * into v_job
    from public.streamvista_processing_jobs
   where id=p_job_id and lease_token=p_lease_token and status in ('processing','verifying')
   for update;
  if not found then return false; end if;

  if not exists(
    select 1 from public.streamvista_processing_entitlements e
    join public.streamvista_service_orders o on o.id=e.service_order_id
    where e.id=v_job.entitlement_id and e.owner_user_id=v_job.owner_user_id
      and e.project_id=v_job.project_id and e.status='active'
      and e.revoked_at is null and o.owner_user_id=v_job.owner_user_id
      and o.project_id=v_job.project_id and o.payment_status='paid' and o.order_status='confirmed'
  ) then
    update public.streamvista_processing_jobs
       set status='cancelled',lease_token=null,lease_expires_at=null,worker_id=null,
           last_error_code='ENTITLEMENT_REVOKED',updated_at=now()
     where id=p_job_id;
    update public.streamvista_service_orders
       set processing_status='failed',updated_at=now()
     where id=v_job.service_order_id and processing_status not in ('approved','delivered');
    return false;
  end if;

  v_delay := least(3600,(30 * power(2,greatest(0,v_job.attempt_count-1)))::integer);
  update public.streamvista_processing_jobs
     set status=case when attempt_count>=max_attempts then 'failed' else 'retry_wait' end,
         next_attempt_at=now()+make_interval(secs=>v_delay),
         last_error_code=left(coalesce(p_error_code,'WORKER_ERROR'),120),
         last_error_message=left(coalesce(p_error_message,'Processing attempt failed'),500),
         lease_token=null,lease_expires_at=null,worker_id=null,updated_at=now()
   where id=p_job_id and lease_token=p_lease_token;
  get diagnostics v_count=row_count;
  update public.streamvista_service_orders
     set processing_status=case when v_job.attempt_count>=v_job.max_attempts then 'failed' else 'processing' end,
         updated_at=now()
   where id=v_job.service_order_id and payment_status='paid';
  update public.streamvista_processing_attempts
     set phase='retry',outcome=case when v_job.attempt_count>=v_job.max_attempts
                                   then 'permanent_failure' else 'retryable_failure' end,
         finished_at=now(),error_code=left(coalesce(p_error_code,'WORKER_ERROR'),120),
         error_message=left(coalesce(p_error_message,'Processing attempt failed'),500),
         duration_ms=(extract(epoch from (now()-started_at))*1000)::bigint
   where job_id=p_job_id and attempt_number=v_job.attempt_count and phase='claimed';
  return v_count=1;
end;
$$;

revoke all on function public.claim_streamvista_processing_job(text,integer) from public,anon,authenticated;
revoke all on function public.heartbeat_streamvista_processing_job(uuid,uuid,integer,integer) from public,anon,authenticated;
revoke all on function public.set_streamvista_processing_verifying(uuid,uuid) from public,anon,authenticated;
revoke all on function public.complete_streamvista_processing_job(uuid,uuid,text,bigint,text,text,jsonb,text) from public,anon,authenticated;
revoke all on function public.retry_streamvista_processing_job(uuid,uuid,text,text) from public,anon,authenticated;

grant execute on function public.claim_streamvista_processing_job(text,integer) to service_role;
grant execute on function public.heartbeat_streamvista_processing_job(uuid,uuid,integer,integer) to service_role;
grant execute on function public.set_streamvista_processing_verifying(uuid,uuid) to service_role;
grant execute on function public.complete_streamvista_processing_job(uuid,uuid,text,bigint,text,text,jsonb,text) to service_role;
grant execute on function public.retry_streamvista_processing_job(uuid,uuid,text,text) to service_role;

     or p_output_content_type is distinct from 'video/mp4'
     or p_output_probe is null
     or p_output_storage_path !~ '^streamvista-testing/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/[^/]+\.mp4$'
     or not coalesce((p_output_probe->'streams') @> '[{"codec_type":"video"}]'::jsonb,false) then
    raise exception 'invalid verified processing output' using errcode='22023';
  end if;

  select j.* into v_job
    from public.streamvista_processing_jobs j
   where j.id=p_job_id and j.lease_token=p_lease_token and j.status='verifying'
   for update;
  if not found then return false; end if;

  if p_output_storage_path is distinct from format(
       'streamvista-testing/%s/%s/%s/%s.mp4',
       v_job.owner_user_id::text,v_job.project_id::text,v_job.id::text,p_rendition_profile
     ) then
    raise exception 'output key does not match claimed job' using errcode='22023';
  end if;

  if not exists(
    select 1 from public.streamvista_processing_entitlements e
    join public.streamvista_service_orders o on o.id=e.service_order_id
    where e.id=v_job.entitlement_id and e.owner_user_id=v_job.owner_user_id
      and e.project_id=v_job.project_id and e.status='active'
      and e.revoked_at is null and o.owner_user_id=v_job.owner_user_id
      and o.project_id=v_job.project_id and o.payment_status='paid' and o.order_status='confirmed'
  ) then
    update public.streamvista_processing_jobs
       set status='cancelled',lease_token=null,lease_expires_at=null,worker_id=null,
           last_error_code='ENTITLEMENT_REVOKED',updated_at=now()
     where id=p_job_id;
    return false;
  end if;

  update public.streamvista_processing_jobs
     set status='completed',output_storage_path=p_output_storage_path,
         output_byte_size=p_output_byte_size,output_sha256=lower(p_output_sha256),
         output_content_type=p_output_content_type,output_probe=p_output_probe,
         rendition_profile=p_rendition_profile,progress_percent=100,completed_at=now(),
         lease_token=null,lease_expires_at=null,worker_id=null,updated_at=now()
   where id=p_job_id and lease_token=p_lease_token;
  get diagnostics v_count=row_count;
  if v_count=1 then
    update public.streamvista_service_orders
       set processing_status='human_review',updated_at=now()
     where id=v_job.service_order_id and payment_status='paid' and order_status='confirmed';
    update public.streamvista_processing_attempts
       set phase='completed',outcome='succeeded',finished_at=now(),
           duration_ms=(extract(epoch from (now()-started_at))*1000)::bigint
     where job_id=p_job_id and attempt_number=v_job.attempt_count and phase='claimed';
  end if;
  return v_count=1;
end;
$$;

create or replace function public.retry_streamvista_processing_job(
  p_job_id uuid,p_lease_token uuid,p_error_code text,p_error_message text
) returns boolean
language plpgsql security definer set search_path to 'pg_catalog','public'
as $$
declare v_job public.streamvista_processing_jobs%rowtype; v_count integer; v_delay integer;
begin
  select * into v_job
    from public.streamvista_processing_jobs
   where id=p_job_id and lease_token=p_lease_token and status in ('processing','verifying')
   for update;
  if not found then return false; end if;

  if not exists(
    select 1 from public.streamvista_processing_entitlements e
    join public.streamvista_service_orders o on o.id=e.service_order_id
    where e.id=v_job.entitlement_id and e.owner_user_id=v_job.owner_user_id
      and e.project_id=v_job.project_id and e.status='active'
      and e.revoked_at is null and o.owner_user_id=v_job.owner_user_id
      and o.project_id=v_job.project_id and o.payment_status='paid' and o.order_status='confirmed'
  ) then
    update public.streamvista_processing_jobs
       set status='cancelled',lease_token=null,lease_expires_at=null,worker_id=null,
           last_error_code='ENTITLEMENT_REVOKED',updated_at=now()
     where id=p_job_id;
    return false;
  end if;

  v_delay := least(3600,(30 * power(2,greatest(0,v_job.attempt_count-1)))::integer);
  update public.streamvista_processing_jobs
     set status=case when attempt_count>=max_attempts then 'failed' else 'retry_wait' end,
         next_attempt_at=now()+make_interval(secs=>v_delay),
         last_error_code=left(coalesce(p_error_code,'WORKER_ERROR'),120),
         last_error_message=left(coalesce(p_error_message,'Processing attempt failed'),500),
         lease_token=null,lease_expires_at=null,worker_id=null,updated_at=now()
   where id=p_job_id and lease_token=p_lease_token;
  get diagnostics v_count=row_count;
  update public.streamvista_service_orders
     set processing_status=case when v_job.attempt_count>=v_job.max_attempts then 'failed' else 'processing' end,
         updated_at=now()
   where id=v_job.service_order_id and payment_status='paid';
  update public.streamvista_processing_attempts
     set phase='retry',outcome=case when v_job.attempt_count>=v_job.max_attempts
                                   then 'permanent_failure' else 'retryable_failure' end,
         finished_at=now(),error_code=left(coalesce(p_error_code,'WORKER_ERROR'),120),
         error_message=left(coalesce(p_error_message,'Processing attempt failed'),500),
         duration_ms=(extract(epoch from (now()-started_at))*1000)::bigint
   where job_id=p_job_id and attempt_number=v_job.attempt_count and phase='claimed';
  return v_count=1;
end;
$$;

revoke all on function public.claim_streamvista_processing_job(text,integer) from public,anon,authenticated;
revoke all on function public.heartbeat_streamvista_processing_job(uuid,uuid,integer,integer) from public,anon,authenticated;
revoke all on function public.set_streamvista_processing_verifying(uuid,uuid) from public,anon,authenticated;
revoke all on function public.complete_streamvista_processing_job(uuid,uuid,text,bigint,text,text,jsonb,text) from public,anon,authenticated;
revoke all on function public.retry_streamvista_processing_job(uuid,uuid,text,text) from public,anon,authenticated;

grant execute on function public.claim_streamvista_processing_job(text,integer) to service_role;
grant execute on function public.heartbeat_streamvista_processing_job(uuid,uuid,integer,integer) to service_role;
grant execute on function public.set_streamvista_processing_verifying(uuid,uuid) to service_role;
grant execute on function public.complete_streamvista_processing_job(uuid,uuid,text,bigint,text,text,jsonb,text) to service_role;
grant execute on function public.retry_streamvista_processing_job(uuid,uuid,text,text) to service_role;
