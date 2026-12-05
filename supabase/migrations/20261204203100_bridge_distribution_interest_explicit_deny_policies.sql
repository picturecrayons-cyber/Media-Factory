-- Defense in depth: distribution interest access is mediated by authenticated server handlers.
-- Direct browser-role reads/writes remain denied if grants are changed accidentally.
drop policy if exists bridge_distribution_interest_requests_deny_browser on public.bridge_distribution_interest_requests;
create policy bridge_distribution_interest_requests_deny_browser
on public.bridge_distribution_interest_requests
for all to anon, authenticated
using (false) with check (false);

drop policy if exists bridge_distribution_interest_events_deny_browser on public.bridge_distribution_interest_events;
create policy bridge_distribution_interest_events_deny_browser
on public.bridge_distribution_interest_events
for all to anon, authenticated
using (false) with check (false);
