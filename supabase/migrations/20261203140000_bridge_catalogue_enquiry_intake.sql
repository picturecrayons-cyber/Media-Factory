-- Extend the existing Bridge enquiry inbox for authenticated, title-scoped buyer enquiries.
-- This reuses bridge_enquiries; it does not create a parallel enquiry/lead table.
alter table public.bridge_enquiries
  add column if not exists enquiry_type text not null default 'GENERAL',
  add column if not exists title_id text references public.bridge_titles(id) on delete set null,
  add column if not exists submitter_user_id text references public.bridge_profiles(user_id) on delete set null,
  add column if not exists source text not null default 'PUBLIC_CONTACT',
  add column if not exists status text not null default 'NEW',
  add column if not exists phone text,
  add column if not exists country text;

do $constraints$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid='public.bridge_enquiries'::regclass
      and conname='bridge_enquiries_enquiry_type_check'
  ) then
    alter table public.bridge_enquiries
      add constraint bridge_enquiries_enquiry_type_check
      check (enquiry_type in ('GENERAL','BUYER_TITLE'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid='public.bridge_enquiries'::regclass
      and conname='bridge_enquiries_source_check'
  ) then
    alter table public.bridge_enquiries
      add constraint bridge_enquiries_source_check
      check (source in ('PUBLIC_CONTACT','PUBLIC_FILM_CATALOGUE'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid='public.bridge_enquiries'::regclass
      and conname='bridge_enquiries_status_check'
  ) then
    alter table public.bridge_enquiries
      add constraint bridge_enquiries_status_check
      check (status in ('NEW','IN_REVIEW','RESPONDED','CLOSED'));
  end if;
end
$constraints$;

create index if not exists bridge_enquiries_catalogue_buyer_recent_idx
  on public.bridge_enquiries(submitter_user_id,title_id,created_at desc)
  where source='PUBLIC_FILM_CATALOGUE';

-- Enquiry details are server-side inbox data. Browser roles cannot read or write them.
alter table public.bridge_enquiries enable row level security;
revoke all privileges on table public.bridge_enquiries from public, anon, authenticated;
grant all privileges on table public.bridge_enquiries to service_role;

comment on table public.bridge_enquiries is
  'Canonical Bridge business enquiry inbox, including authenticated title-scoped buyer catalogue enquiries.';
