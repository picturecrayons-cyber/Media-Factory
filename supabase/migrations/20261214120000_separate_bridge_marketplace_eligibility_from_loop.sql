-- Separate Bridge buyer-marketplace eligibility from Crayons Loop delivery readiness.
-- This migration is proposed for review only; it must not be applied to Production
-- without a separate, explicit database-migration approval.

create or replace function public.bridge_title_marketplace_eligibility(p_title_id text)
returns boolean
language plpgsql
stable
set search_path = public, pg_temp
as $function$
declare
  has_title_hold boolean := false;
begin
  -- Some deployed environments do not yet have bridge_title_controls.
  -- When present, respect HOLD/BLOCK without introducing a hard schema dependency.
  if to_regclass('public.bridge_title_controls') is not null then
    execute
      'select exists (
         select 1 from public.bridge_title_controls
         where title_id = $1 and control_state in (''HOLD'',''BLOCK'')
       )'
      into has_title_hold
      using p_title_id;
  end if;

  if has_title_hold then
    return false;
  end if;

  return exists (
    select 1
    from public.bridge_titles t
    where t.id = p_title_id
      and t.status in ('LICENSING_READY','LIVE_FOR_BUYERS','IN_NEGOTIATION','LICENSED','DELIVERED')
      and t.master_key is not null
      and t.poster_key is not null
      and exists (
        select 1
        from public.bridge_rights_grants g
        join public.bridge_legal_cases lc
          on lc.title_id = g.title_id
         and lc.status = 'APPROVED'
         and lc.rights_grant_id = g.id
        where g.title_id = t.id
          and g.status = 'VALID'
          and exists (
            select 1 from jsonb_array_elements_text(case when jsonb_typeof(g.territories) = 'array' then g.territories else '[]'::jsonb end) scope(value)
            where upper(trim(scope.value)) = 'WORLDWIDE'
          )
          and exists (
            select 1 from jsonb_array_elements_text(case when jsonb_typeof(g.languages) = 'array' then g.languages else '[]'::jsonb end) scope(value)
            where lower(trim(scope.value)) = lower(trim(t.language))
          )
          and exists (
            select 1 from jsonb_array_elements_text(case when jsonb_typeof(g.media) = 'array' then g.media else '[]'::jsonb end) scope(value)
            where upper(trim(scope.value)) = 'OTT / STREAMING'
          )
          and g.window_start is not null and g.window_start <= now()
          and g.window_end is not null and g.window_end > now()
          and g.evidence->0->'commercialTerms'->>'rightsOwnerSharePct' = '80'
          and g.evidence->0->'commercialTerms'->>'distributorSharePct' = '20'
          and g.evidence->0->'commercialTerms'->>'exploitationModel' = 'TVOD'
          and nullif(trim(g.evidence->0->'commercialTerms'->>'agreementVersion'), '') is not null
      )
      and exists (
        select 1
        from public.bridge_qc_cases q
        where q.title_id = t.id
          and q.status = 'PASSED'
          and q.reviewer_findings->0->>'masterKey' = t.master_key
          and q.reviewer_findings->0->>'posterKey' = t.poster_key
      )
      and exists (
        select 1
        from public.bridge_title_document_links dl
        join public.bridge_creator_documents d
          on d.id = dl.document_id
         and d.status = 'VERIFIED'
         and d.revoked_at is null
        join public.bridge_legal_evidence_reviews er
          on er.title_id = dl.title_id
         and er.document_id = dl.document_id
         and er.source_kind = 'creator_document'
         and er.decision = 'ACCEPTED_AS_EVIDENCE'
        where dl.title_id = t.id
          and upper(dl.evidence_type) in ('OWNERSHIP_CHAIN_OF_TITLE','CHAIN_OF_TITLE')
      )
  );
end;
$function$;

create or replace function public.bridge_assert_marketplace_eligible(p_title_id text)
returns void
language plpgsql
stable
set search_path = public, pg_temp
as $function$
begin
  if not public.bridge_title_marketplace_eligibility(p_title_id) then
    raise exception 'TITLE_NOT_MARKETPLACE_ELIGIBLE: valid rights, matching approved Legal case, current QC and accepted chain-of-title evidence are required';
  end if;
end;
$function$;

-- Buyer visibility is Bridge marketplace visibility. It deliberately does not
-- depend on Loop OTT preparation, consumer packaging, editorial curation,
-- final delivery certifications, or a Loop destination package.
create or replace function public.bridge_title_buyer_visibility(p_title_id text)
returns boolean
language sql
stable
set search_path = public, pg_temp
as $function$
  select exists (
    select 1
    from public.bridge_titles t
    where t.id = p_title_id
      and t.status in ('LIVE_FOR_BUYERS','IN_NEGOTIATION','LICENSED','DELIVERED')
      and public.bridge_title_marketplace_eligibility(t.id)
  );
$function$;

-- Preserve the existing return type across Production/Testing schema variants.
do $migration$
declare
  current_result text := pg_get_function_result('public.bridge_assert_buyer_publishable(text)'::regprocedure);
begin
  if current_result = 'boolean' then
    execute $fn$
      create or replace function public.bridge_assert_buyer_publishable(p_title_id text)
      returns boolean
      language plpgsql
      stable
      set search_path = public, pg_temp
      as $body$
      begin
        if not public.bridge_title_buyer_visibility(p_title_id) then
          raise exception 'TITLE_NOT_BUYER_PUBLISHABLE: Bridge marketplace eligibility and LIVE_FOR_BUYERS lifecycle are required';
        end if;
        return true;
      end;
      $body$;
    $fn$;
  elsif current_result = 'void' then
    execute $fn$
      create or replace function public.bridge_assert_buyer_publishable(p_title_id text)
      returns void
      language plpgsql
      stable
      set search_path = public, pg_temp
      as $body$
      begin
        if not public.bridge_title_buyer_visibility(p_title_id) then
          raise exception 'TITLE_NOT_BUYER_PUBLISHABLE: Bridge marketplace eligibility and LIVE_FOR_BUYERS lifecycle are required';
        end if;
      end;
      $body$;
    $fn$;
  else
    raise exception 'Unsupported bridge_assert_buyer_publishable return type: %', current_result;
  end if;
end;
$migration$;

-- BEFORE UPDATE runs while the stored row still has its old lifecycle status.
-- Check pre-listing eligibility rather than the post-listing visibility predicate.
create or replace function public.bridge_block_uncertified_live_title()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $function$
begin
  if new.status = 'LIVE_FOR_BUYERS'
     and (tg_op = 'INSERT' or old.status is distinct from new.status) then
    if tg_op <> 'UPDATE' or old.status <> 'LICENSING_READY' then
      raise exception 'TITLE_NOT_LISTABLE: only LICENSING_READY titles may enter LIVE_FOR_BUYERS';
    end if;
    perform public.bridge_assert_marketplace_eligible(new.id);
  end if;
  return new;
end;
$function$;

drop trigger if exists bridge_block_uncertified_live_title on public.bridge_titles;
create trigger bridge_block_uncertified_live_title
before insert or update of status on public.bridge_titles
for each row execute function public.bridge_block_uncertified_live_title();

-- These helpers are internal server-side checks. Supabase's default function
-- privileges grant EXECUTE to anon/authenticated, so revoke those explicitly.
revoke all on function public.bridge_title_marketplace_eligibility(text) from public, anon, authenticated;
revoke all on function public.bridge_title_buyer_visibility(text) from public, anon, authenticated;
revoke all on function public.bridge_assert_marketplace_eligible(text) from public, anon, authenticated;
revoke all on function public.bridge_assert_buyer_publishable(text) from public, anon, authenticated;
grant execute on function public.bridge_title_marketplace_eligibility(text) to service_role;
grant execute on function public.bridge_title_buyer_visibility(text) to service_role;
grant execute on function public.bridge_assert_marketplace_eligible(text) to service_role;
grant execute on function public.bridge_assert_buyer_publishable(text) to service_role;
