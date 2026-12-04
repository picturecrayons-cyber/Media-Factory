-- Owner-side distribution interest is a request for discussion, never a rights grant.
-- Source migration only. Do not apply to hosted Testing or Production without separate approval.
create table if not exists public.bridge_distribution_interest_requests (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  owner_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  owner_account_type text not null check (owner_account_type in ('independent_creator','studio')),
  owner_organization_id uuid references public.bridge_organizations(id) on delete restrict,
  target_platform text not null check (length(target_platform) between 2 and 160),
  territories text[] not null check (cardinality(territories) between 1 and 20),
  languages text[] not null check (cardinality(languages) between 1 and 20),
  exploitation_types text[] not null check (cardinality(exploitation_types) between 1 and 10),
  owner_notes text not null default '' check (length(owner_notes) <= 2000),
  status text not null default 'SUBMITTED'
    check (status in ('SUBMITTED','UNDER_REVIEW','NEEDS_INFORMATION','DISCUSSION','DECLINED','CLOSED')),
  owner_message text,
  owner_response text,
  reviewer_note text,
  submitted_by text not null references public.bridge_profiles(user_id) on delete restrict,
  reviewed_by text references public.bridge_profiles(user_id) on delete restrict,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bridge_distribution_interest_owner_scope check (
    (owner_account_type='independent_creator' and owner_organization_id is null)
    or (owner_account_type='studio' and owner_organization_id is not null)
  )
);
create index if not exists bridge_distribution_interest_owner_idx
  on public.bridge_distribution_interest_requests(owner_user_id,created_at desc);
create index if not exists bridge_distribution_interest_org_idx
  on public.bridge_distribution_interest_requests(owner_organization_id,created_at desc)
  where owner_organization_id is not null;
create index if not exists bridge_distribution_interest_queue_idx
  on public.bridge_distribution_interest_requests(status,created_at asc);
create table if not exists public.bridge_distribution_interest_events (
  id bigserial primary key,
  request_id uuid not null references public.bridge_distribution_interest_requests(id) on delete restrict,
  actor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  action text not null check (action in ('SUBMITTED','REVIEW_STARTED','INFORMATION_REQUESTED','OWNER_INFORMATION_PROVIDED','DISCUSSION_OPENED','DECLINED','CLOSED')),
  from_status text,
  to_status text not null check (to_status in ('SUBMITTED','UNDER_REVIEW','NEEDS_INFORMATION','DISCUSSION','DECLINED','CLOSED')),
  note text,
  created_at timestamptz not null default now()
);
create index if not exists bridge_distribution_interest_events_request_idx
  on public.bridge_distribution_interest_events(request_id,created_at desc);
alter table public.bridge_distribution_interest_requests enable row level security;
alter table public.bridge_distribution_interest_events enable row level security;
revoke all on public.bridge_distribution_interest_requests,public.bridge_distribution_interest_events from public,anon,authenticated,service_role;
grant select,insert,update on public.bridge_distribution_interest_requests to service_role;
grant select,insert on public.bridge_distribution_interest_events to service_role;
revoke all on sequence public.bridge_distribution_interest_events_id_seq from public,anon,authenticated,service_role;
grant usage,select on sequence public.bridge_distribution_interest_events_id_seq to service_role;
create or replace function public.bridge_reject_distribution_interest_event_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'Distribution interest history is append-only'; end;
$$;
revoke all on function public.bridge_reject_distribution_interest_event_mutation() from public,anon,authenticated;
drop trigger if exists bridge_distribution_interest_events_immutable on public.bridge_distribution_interest_events;
create trigger bridge_distribution_interest_events_immutable before update or delete
on public.bridge_distribution_interest_events for each row
execute function public.bridge_reject_distribution_interest_event_mutation();
