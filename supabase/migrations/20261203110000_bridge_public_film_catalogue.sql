-- Keep the catalogue server-derived: public visibility is the existing Bridge six-gate buyer publication predicate.
-- No title, grant, gate, rights or publication rows are created or modified by this migration.
create or replace function public.bridge_public_catalogue_titles()
returns table (
  id text,
  slug text,
  name text,
  name_ml text,
  synopsis text,
  language text,
  year integer,
  runtime_minutes integer,
  content_type text,
  country_of_origin text,
  release_date date,
  credits jsonb,
  poster_key text,
  status text,
  licensing_fee_paise integer
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select t.id, t.slug, t.name, t.name_ml, t.synopsis, t.language, t.year,
         t.runtime_minutes, t.content_type, t.country_of_origin, t.release_date,
         t.credits,
         case when exists (
           select 1 from public.bridge_assets a
           where a.title_id = t.id
             and a.s3_key = t.poster_key
             and a.kind in ('poster', 'poster_vertical')
             and a.byte_size > 0 and a.byte_size <= 20971520
             and a.content_type in ('image/jpeg','image/png','image/webp','image/avif')
         ) then t.poster_key else null end as poster_key,
         t.status,
         t.licensing_fee_paise
  from public.bridge_titles t
  where t.merged_into_title_id is null
    and t.status in ('LIVE_FOR_BUYERS','IN_NEGOTIATION','LICENSED','DELIVERED')
    and public.bridge_title_buyer_visibility(t.id)
  order by t.updated_at desc
  limit 200;
$$;
revoke all on function public.bridge_public_catalogue_titles() from public, anon, authenticated;
grant execute on function public.bridge_public_catalogue_titles() to service_role;
comment on function public.bridge_public_catalogue_titles() is
  'Public Bridge buyer-discovery listing. SECURITY DEFINER, service_role only; filters by canonical six-gate Bridge buyer visibility and returns no storage master/screener keys.';
