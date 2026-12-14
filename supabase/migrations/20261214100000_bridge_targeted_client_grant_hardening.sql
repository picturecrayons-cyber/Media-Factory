-- Tighten client table capabilities without changing row-level policies.
-- Existing authenticated owner/admin CRUD paths remain available where required.
-- Privileges that RLS cannot safely constrain (TRUNCATE/REFERENCES/TRIGGER)
-- are removed, along with DELETE where no application delete path exists.

do $$
begin
  if to_regclass('public.bridge_buyer_prospects') is not null then
    execute 'revoke delete, truncate, references, trigger on table public.bridge_buyer_prospects from public, anon, authenticated';
  end if;

  if to_regclass('public.bridge_production_assets') is not null then
    execute 'revoke truncate, references, trigger on table public.bridge_production_assets from public, anon, authenticated';
  end if;

  if to_regclass('public.bridge_delivery_jobs') is not null then
    execute 'revoke delete, truncate, references, trigger on table public.bridge_delivery_jobs from public, anon, authenticated';
  end if;

  if to_regclass('public.bridge_story_concept_submissions') is not null then
    -- Anonymous access is already denied by RLS; remove the unnecessary table grants too.
    execute 'revoke all on table public.bridge_story_concept_submissions from public, anon';
  end if;
end
$$;
