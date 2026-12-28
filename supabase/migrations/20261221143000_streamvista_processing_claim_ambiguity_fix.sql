-- Correct the claim CTE column reference where RETURNS TABLE output names overlap table columns.
create or replace function public.claim_streamvista_processing_job(
  p_worker_id text,
  p_lease_seconds integer default 300
)
returns table(
  job_id uuid, lease_token uuid, attempt_count integer, service_order_id uuid,
  entitlement_id uuid, owner_user_id uuid, project_id uuid, service_id text,
  quantity integer, input_asset_id uuid, input_storage_path text,
  input_file_name text, input_content_type text, input_byte_size bigint,
  input_sha256 text, rendition_profile text
)
language plpgsql
security definer
set search_path to 'pg_catalog','public'
as $$
declare
  v_job public.streamvista_processing_jobs%rowtype;
  v_asset public.streamvista_project_assets%rowtype;
begin
  if p_worker_id is null or length(trim(p_worker_id)) not between 3 and 120
     or p_lease_seconds not between 60 and 1800 then
    raise exception 'invalid worker lease request' using errcode='22023';
  end if;

  -- Exhausted jobs cannot remain stuck in a reclaimable state.
  with exhausted as (
    update public.streamvista_processing_jobs j
       set status='failed',
           lease_token=null,
           lease_expires_at=null,
           worker_id=null,
           last_error_code='MAX_ATTEMPTS_EXHAUSTED',
           last_error_message='Worker lease expired after maximum attempts.',
           updated_at=now()
     where j.status in ('queued','retry_wait','processing','verifying')
       and j.attempt_count >= j.max_attempts
       and (j.status in ('queued','retry_wait') or j.lease_expires_at < now())
    returning j.service_order_id
  )
  update public.streamvista_service_orders o
     set processing_status='failed',updated_at=now()
   where o.payment_status='paid'
     and o.id in (select exhausted.service_order_id from exhausted)
     and o.processing_status not in ('approved','delivered');

  select j.* into v_job
    from public.streamvista_processing_jobs j
    join public.streamvista_processing_entitlements e
      on e.id=j.entitlement_id
     and e.service_order_id=j.service_order_id
     and e.owner_user_id=j.owner_user_id
     and e.project_id=j.project_id
    join public.streamvista_service_orders o
      on o.id=j.service_order_id
     and o.owner_user_id=j.owner_user_id
     and o.project_id=j.project_id
   where e.status='active'
     and e.revoked_at is null
     and o.payment_status='paid'
     and o.order_status='confirmed'
     and (
       (j.status in ('queued','retry_wait') and j.next_attempt_at <= now())
       or (j.status in ('processing','verifying') and j.lease_expires_at < now())
     )
     and j.attempt_count < j.max_attempts
   order by j.next_attempt_at, j.created_at
   limit 1
   for update of j skip locked;

  if not found then
    return;
  end if;

  select a.* into v_asset
    from public.streamvista_project_assets a
   where a.project_id=v_job.project_id
     and a.order_id=v_job.service_order_id
     and a.owner_user_id=v_job.owner_user_id
     and a.upload_status='available'
     and a.asset_role='source'
     and a.byte_size>0
     and a.sha256 ~ '^[a-f0-9]{64}$'
     and a.content_type like 'video/%'
   order by a.created_at desc
   limit 1;

  if not found then
    update public.streamvista_processing_jobs
       set status='failed',
           attempt_count=attempt_count+1,
           last_error_code='AVAILABLE_SOURCE_NOT_FOUND',
           last_error_message='No available source video with SHA-256 is linked to this paid order.',
           lease_token=null,
           lease_expires_at=null,
           worker_id=null,
           updated_at=now()
     where id=v_job.id;

    insert into public.streamvista_processing_attempts(
      job_id,attempt_number,worker_id,phase,outcome,finished_at,error_code,error_message
    )
    values(
      v_job.id,v_job.attempt_count+1,trim(p_worker_id),'failed','permanent_failure',now(),
      'AVAILABLE_SOURCE_NOT_FOUND','No available source video linked to paid order.'
    );

    update public.streamvista_service_orders
       set processing_status='failed',updated_at=now()
     where id=v_job.service_order_id
       and payment_status='paid'
       and processing_status not in ('approved','delivered');
    return;
  end if;

  if v_job.status in ('processing','verifying') then
    update public.streamvista_processing_attempts
       set phase='retry',
           outcome='retryable_failure',
           finished_at=now(),
           error_code='WORKER_LEASE_EXPIRED',
           error_message='Worker lease expired; job reclaimed.',
           duration_ms=(extract(epoch from (now()-started_at))*1000)::bigint
     where job_id=v_job.id
       and attempt_number=v_job.attempt_count
       and phase='claimed';
  end if;

  update public.streamvista_processing_jobs j
     set status='processing',
         worker_id=trim(p_worker_id),
         lease_token=gen_random_uuid(),
         lease_expires_at=now()+make_interval(secs=>p_lease_seconds),
         heartbeat_at=now(),
         started_at=coalesce(j.started_at,now()),
         attempt_count=j.attempt_count+1,
         progress_percent=0,
         updated_at=now()
   where j.id=v_job.id
  returning j.* into v_job;

  insert into public.streamvista_processing_attempts(job_id,attempt_number,worker_id,phase,outcome)
  values(v_job.id,v_job.attempt_count,trim(p_worker_id),'claimed','running');

  update public.streamvista_service_orders
     set processing_status='processing',updated_at=now()
   where id=v_job.service_order_id
     and payment_status='paid'
     and order_status='confirmed';

  return query
  select v_job.id,v_job.lease_token,v_job.attempt_count,v_job.service_order_id,
         v_job.entitlement_id,v_job.owner_user_id,v_job.project_id,v_job.service_id,
         v_job.quantity,v_asset.id,v_asset.storage_path,v_asset.file_name,
         v_asset.content_type,v_asset.byte_size,v_asset.sha256,
         coalesce(v_job.rendition_profile,'loop-1080p-h264');
end;
$$;


revoke all on function public.claim_streamvista_processing_job(text,integer) from public,anon,authenticated;
grant execute on function public.claim_streamvista_processing_job(text,integer) to service_role;
