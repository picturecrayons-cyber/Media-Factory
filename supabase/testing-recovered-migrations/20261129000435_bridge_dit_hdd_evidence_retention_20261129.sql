-- Keep DIT verification evidence append-only and prevent session deletion from cascading it away.
alter table public.bridge_dit_hdd_verifications
  drop constraint if exists bridge_dit_hdd_verifications_session_id_fkey;
alter table public.bridge_dit_hdd_verifications
  add constraint bridge_dit_hdd_verifications_session_id_fkey
  foreign key (session_id) references public.bridge_dit_ingest_sessions(id) on delete restrict;
revoke delete on table public.bridge_dit_hdd_verifications from public, anon, authenticated, service_role;
create or replace function public.bridge_dit_prevent_hdd_evidence_delete()
returns trigger language plpgsql as $$
begin
  raise exception 'DIT physical HDD verification evidence is append-only; archive the ingest session instead of deleting evidence';
end;
$$;
drop trigger if exists bridge_dit_hdd_evidence_no_delete on public.bridge_dit_hdd_verifications;
create trigger bridge_dit_hdd_evidence_no_delete
  before delete on public.bridge_dit_hdd_verifications
  for each row execute function public.bridge_dit_prevent_hdd_evidence_delete();
