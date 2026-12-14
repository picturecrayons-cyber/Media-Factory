-- Tighten targeted client table capabilities without changing RLS predicates or rows.
-- Keep owner-scoped authenticated CRUD on production assets; remove MAINTAIN.
-- Delivery jobs are internal-only under the existing authenticated RLS policy.
-- Buyer prospects remain authenticated admin-only under their existing policies.
-- Story/Concept anonymous grants are removed; authenticated owner CRUD remains.

do $$
begin
  if to_regclass('public.bridge_buyer_prospects') is not null then
    execute 'revoke delete, truncate, references, trigger, maintain on table public.bridge_buyer_prospects from public, anon, authenticated';
  end if;

  if to_regclass('public.bridge_production_assets') is not null then
    execute 'revoke truncate, references, trigger, maintain on table public.bridge_production_assets from public, anon, authenticated';
  end if;

  if to_regclass('public.bridge_delivery_jobs') is not null then
    execute 'revoke all on table public.bridge_delivery_jobs from public, anon';
    execute 'revoke delete, truncate, references, trigger, maintain on table public.bridge_delivery_jobs from public, anon, authenticated';
  end if;

  if to_regclass('public.bridge_story_concept_submissions') is not null then
    execute 'revoke all on table public.bridge_story_concept_submissions from public, anon';
    execute 'revoke maintain on table public.bridge_story_concept_submissions from authenticated';
  end if;
end
$$;
