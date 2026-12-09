create table if not exists public.bridge_internal_test_asset_verifications (
  id bigserial primary key,
  run_id uuid not null,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  asset_id text,
  object_key text,
  status text not null check (status in ('Verified', 'Missing', 'Mismatch', 'Unable to Check', 'NO_ASSETS')),
  expected_byte_size bigint,
  observed_byte_size bigint,
  expected_content_type text,
  observed_content_type text,
  checked_by text not null,
  checked_at timestamptz not null default now(),
  detail text not null,
  created_at timestamptz not null default now()
);

create index if not exists bridge_internal_test_asset_verifications_title_run_idx
  on public.bridge_internal_test_asset_verifications (title_id, checked_at desc);

create index if not exists bridge_internal_test_asset_verifications_run_idx
  on public.bridge_internal_test_asset_verifications (run_id);

comment on table public.bridge_internal_test_asset_verifications is
  'Append-only evidence from read-only OCI HEAD checks of internal-test assets in isolated Testing Preview.';


create or replace function public.reject_internal_test_asset_verification_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Internal test asset verification evidence is append-only';
end;
$$;

drop trigger if exists bridge_internal_test_asset_verifications_no_update on public.bridge_internal_test_asset_verifications;
create trigger bridge_internal_test_asset_verifications_no_update
before update or delete on public.bridge_internal_test_asset_verifications
for each row execute function public.reject_internal_test_asset_verification_mutation();
