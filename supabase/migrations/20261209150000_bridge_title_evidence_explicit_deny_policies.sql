-- Explicit deny policies document the server-only access contract for
-- evidence checklist metadata and reviewer decisions. Service role bypasses RLS;
-- browser roles must never access these tables directly.

do $$
declare
  item record;
begin
  for item in
    select * from (values
      ('bridge_title_evidence_requirements', 'bridge_title_evidence_requirements_deny_browser'),
      ('bridge_title_evidence_events', 'bridge_title_evidence_events_deny_browser'),
      ('bridge_legal_evidence_reviews', 'bridge_legal_evidence_reviews_deny_browser'),
      ('bridge_title_legal_reviewer_assignments', 'bridge_title_legal_reviewer_assignments_deny_browser')
    ) as t(table_name, policy_name)
  loop
    execute format('drop policy if exists %I on public.%I', item.policy_name, item.table_name);
    execute format(
      'create policy %I on public.%I for all to anon, authenticated using (false) with check (false)',
      item.policy_name, item.table_name
    );
  end loop;
end;
$$;
