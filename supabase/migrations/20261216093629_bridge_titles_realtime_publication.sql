-- Enable authenticated, RLS-governed realtime invalidation for Bridge title records.
-- The client consumes events only as invalidation signals and reloads authoritative
-- title data through the existing server function.
do $$
begin
  if exists (
    select 1 from pg_publication where pubname = 'supabase_realtime'
  ) and not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'bridge_titles'
  ) then
    alter publication supabase_realtime add table public.bridge_titles;
  end if;
end
$$;
