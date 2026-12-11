-- Keep the assignment ledger server-only even if a future table grant is
-- accidentally added. The policy is an explicit deny for authenticated clients.
create policy bridge_title_operational_assignments_client_deny
  on public.bridge_title_operational_assignments
  for all
  to authenticated
  using (false)
  with check (false);
