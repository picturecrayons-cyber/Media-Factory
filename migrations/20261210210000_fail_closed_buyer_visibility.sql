-- Buyer visibility is title-scoped and requires the exact current QC version,
-- a currently valid title-specific rights grant, its independent assigned Legal
-- Reviewer decision, and a destination package bound to those same records.
-- This is additive: it does not publish titles or change existing Production rows.
create or replace function public.bridge_title_buyer_visibility(p_title_id text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.bridge_titles t
    join public.bridge_title_gate_certifications gates
      on gates.title_id = t.id
    join public.bridge_rights_grants grant_record
      on grant_record.title_id = t.id
     and grant_record.status = 'VALID'
     and grant_record.window_start is not null
     and grant_record.window_start <= now()
     and grant_record.window_end is not null
     and grant_record.window_end > now()
    join public.bridge_qc_cases qc
      on qc.title_id = t.id
     and qc.status = 'PASSED'
     and qc.asset_version_id is not null
    join public.bridge_asset_versions current_master
      on current_master.id = qc.asset_version_id
     and current_master.title_id = t.id
     and current_master.s3_key = t.master_key
    join public.bridge_legal_cases legal
      on legal.title_id = t.id
     and legal.status = 'APPROVED'
     and legal.reviewed_by is not null
     and legal.reviewed_at is not null
     and coalesce(legal.evidence, '[]'::jsonb)
           @> jsonb_build_array(jsonb_build_object('grantId', grant_record.id::text))
    join public.bridge_profiles reviewer
      on reviewer.user_id = legal.reviewed_by
     and reviewer.internal_role = 'legal_reviewer'
     and reviewer.email_verified = true
    join public.bridge_title_legal_reviewer_assignments assignment
      on assignment.title_id = t.id
     and assignment.reviewer_user_id = legal.reviewed_by
     and assignment.status = 'ACTIVE'
     and assignment.revoked_at is null
    join public.bridge_destination_packages destination_package
      on destination_package.title_id = t.id
     and destination_package.rights_grant_id = grant_record.id
     and destination_package.qc_case_id = qc.id
     and destination_package.legal_case_id = legal.id
     and destination_package.readiness_state in ('READY','AUTHORIZED','DELIVERED')
    where t.id = p_title_id
      and t.status in ('LIVE_FOR_BUYERS','IN_NEGOTIATION','LICENSED','DELIVERED')
      and t.owner_user_id is not null
      and nullif(trim(t.language), '') is not null
      and nullif(trim(t.master_key), '') is not null
      and nullif(trim(t.poster_key), '') is not null
      and gates.ott_preparation_status = 'READY'
      and gates.packaging_status = 'COMPLETE'
      and gates.curation_status = 'APPROVED'
      and gates.delivery_status = 'READY'
      and grant_record.created_by is not null
      and grant_record.created_by <> legal.reviewed_by
      and jsonb_array_length(
        case when jsonb_typeof(grant_record.territories) = 'array'
          then grant_record.territories else '[]'::jsonb end
      ) > 0
      and jsonb_array_length(
        case when jsonb_typeof(grant_record.languages) = 'array'
          then grant_record.languages else '[]'::jsonb end
      ) > 0
      and jsonb_array_length(
        case when jsonb_typeof(grant_record.media) = 'array'
          then grant_record.media else '[]'::jsonb end
      ) > 0
      and exists (
        select 1
        from jsonb_array_elements_text(
          case when jsonb_typeof(grant_record.languages) = 'array'
            then grant_record.languages else '[]'::jsonb end
        ) granted_language
        where upper(trim(granted_language)) in (upper(trim(t.language)), 'ALL', '*')
      )
      and exists (
        select 1
        from jsonb_array_elements(
          case when jsonb_typeof(grant_record.evidence) = 'array'
            then grant_record.evidence else '[]'::jsonb end
        ) grant_evidence
        where nullif(trim(grant_evidence->>'agreementReference'), '') is not null
          and nullif(trim(grant_evidence->>'ownershipReference'), '') is not null
          and jsonb_typeof(grant_evidence->'commercialTerms') = 'object'
      )
      and exists (
        select 1
        from public.bridge_assets master_asset
        where master_asset.title_id = t.id
          and master_asset.kind = 'master'
          and master_asset.s3_key = t.master_key
          and coalesce(master_asset.byte_size, 0) > 0
      )
      and exists (
        select 1
        from public.bridge_assets artwork
        where artwork.title_id = t.id
          and artwork.kind in ('poster','poster_vertical')
          and artwork.s3_key = t.poster_key
          and coalesce(artwork.byte_size, 0) > 0
      )
      and exists (
        select 1
        from jsonb_array_elements(
          case when jsonb_typeof(qc.reviewer_findings) = 'array'
            then qc.reviewer_findings else '[]'::jsonb end
        ) qc_finding
        where qc_finding->>'masterKey' = t.master_key
          and qc_finding->>'posterKey' = t.poster_key
      )
      and not exists (
        select 1
        from public.bridge_qc_cases newer_qc
        where newer_qc.title_id = t.id
          and newer_qc.created_at > qc.created_at
      )
      and not exists (
        select 1
        from public.bridge_legal_cases newer_legal
        where newer_legal.title_id = t.id
          and coalesce(newer_legal.evidence, '[]'::jsonb)
                @> jsonb_build_array(jsonb_build_object('grantId', grant_record.id::text))
          and (newer_legal.reviewed_at, newer_legal.created_at) >
              (legal.reviewed_at, legal.created_at)
      )
      and legal.reviewed_by <> t.owner_user_id
      and not exists (
        select 1
        from public.bridge_organization_memberships membership
        where t.owner_account_type = 'studio'
          and t.owner_organization_id is not null
          and membership.organization_id = t.owner_organization_id
          and membership.user_id = legal.reviewed_by
          and membership.status = 'active'
      )
  );
$$;

create or replace function public.bridge_assert_buyer_publishable(p_title_id text)
returns void
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.bridge_title_buyer_visibility(p_title_id) then
    raise exception 'TITLE_NOT_BUYER_PUBLISHABLE: exact title rights grant, independent assigned Legal approval, current-version QC, six gate certifications and matching destination package are required';
  end if;
end;
$$;

comment on function public.bridge_title_buyer_visibility(text) is
  'Fail-closed title-specific buyer visibility. Requires a valid scoped rights grant, matching independent assigned Legal decision, QC against current master version, all six gate certifications, and a package bound to the same grant/QC/legal records.';
