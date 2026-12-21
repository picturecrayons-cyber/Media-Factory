revoke all on public.loop_my_rentals from public, anon, authenticated, service_role;
revoke all on public.loop_my_billing from public, anon, authenticated, service_role;
grant select on public.loop_my_rentals to authenticated;
grant select on public.loop_my_billing to authenticated;

revoke all on public.loop_enquiries from public, anon, authenticated, service_role;
grant insert on public.loop_enquiries to service_role;