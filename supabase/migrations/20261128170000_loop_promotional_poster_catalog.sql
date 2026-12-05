-- Public poster-only Loop listings are separate from the full-film catalog.
-- A promotional row is visible only while its Bridge grant, linked legal approval,
-- poster QC, verified OCI object, and publication window are all current.
create or replace function public.public_loop_promotional_catalog()
returns table (
  id text,
  bridge_title_id text,
  slug text,
  title text,
  synopsis text,
  language text,
  year integer,
  runtime_minutes integer,
  status text,
  poster_available boolean
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    l.id,
    l.bridge_title_id,
    l.slug,
    l.title,
    l.synopsis,
    l.language,
    l.release_year,
    l.runtime_minutes,
    'COMING_SOON'::text,
    true
  from public.loop_titles l
  join public.bridge_titles t
    on t.id = l.bridge_title_id
   and t.archived_at is null
  join public.bridge_loop_publications p
    on p.loop_title_id = l.id
   and p.bridge_title_id = t.id
   and p.destination = 'CRAYONS_LOOP'
   and lower(p.authorization_status) = 'authorized'
   and p.approved_at is not null
   and p.revoked_at is null
   and p.window_start is not null
   and p.window_end is not null
   and p.window_start <= now()
   and p.window_end > now()
   and p.territories @> array['WORLDWIDE']::text[]
   and p.languages @> array[l.language]::text[]
   and p.exploitation_models @> array['PROMOTIONAL']::text[]
   and p.metadata->>'publicationKind' = 'PROMOTIONAL'
  join public.bridge_rights_grants g
    on g.id::text = p.metadata->>'rightsGrantId'
   and g.title_id = t.id
   and g.status = 'VALID'
   and g.promotional_rights is true
   and g.window_start is not null
   and g.window_end is not null
   and g.window_start <= p.window_start
   and g.window_end >= p.window_end
   and (
     g.territories ? 'WORLDWIDE'
     or g.territories ? 'GLOBAL'
     or g.territories ? 'ALL'
     or g.territories ? '*'
   )
   and (
     g.languages ? upper(l.language)
     or g.languages ? l.language
     or g.languages ? 'ALL'
     or g.languages ? '*'
   )
   and (
     g.media ? 'CRAYONS_LOOP'
     or g.media ? 'OTT'
     or g.media ? 'STREAMING'
     or g.media ? 'DIGITAL'
     or g.media ? 'ALL'
     or g.media ? '*'
   )
   and (
     not (g.media ?| array['SVOD','TVOD','AVOD','FREE','PROMOTIONAL'])
     or g.media ? 'PROMOTIONAL'
   )
  join public.bridge_legal_cases legal
    on legal.title_id = t.id
   and legal.status = 'APPROVED'
   and legal.evidence->0->>'grantId' = g.id::text
  join public.bridge_assets a
    on a.id::text = p.metadata->>'posterAssetId'
   and a.title_id = t.id
   and a.s3_key = t.poster_key
   and a.kind in ('poster', 'poster_vertical')
   and a.verified_object_key is not null
   and a.storage_verified_at is not null
   and a.checksum_sha256 is not null
   and a.content_type in ('image/jpeg', 'image/png', 'image/webp', 'image/avif')
   and a.byte_size > 0
   and a.storage_business_state = 'ACTIVE'
   and a.restore_state = 'READY'
  where l.status = 'COMING_SOON'
    and l.is_listed is true
    and l.is_published is true
    and exists (
      select 1
      from public.bridge_qc_cases q
      where q.title_id = t.id
        and q.status = 'PASSED'
        and q.reviewer_findings->0->>'posterKey' = t.poster_key
    )
  order by l.created_at desc;
$function$;

revoke all on function public.public_loop_promotional_catalog() from public;
grant execute on function public.public_loop_promotional_catalog() to anon, authenticated, service_role;
