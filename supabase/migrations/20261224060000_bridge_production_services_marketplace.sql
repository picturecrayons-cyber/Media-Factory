-- Crayons Bridge Production Services Marketplace (draft branch migration).
-- Additive schema only. Not applied to any Supabase environment by this commit.
-- Content licensing, Loop entitlements and title publication are intentionally untouched.

create table if not exists public.bridge_service_provider_roles (
  organization_id uuid not null references public.bridge_organizations(id) on delete restrict,
  user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  provider_role text not null check (provider_role in ('OWNER','ADMIN','EQUIPMENT_MANAGER','DIT_OPERATOR','STAFF')),
  granted_by text not null references public.bridge_profiles(user_id) on delete restrict,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (organization_id, user_id, provider_role),
  check (revoked_at is null or revoked_at >= granted_at)
);
create index if not exists bridge_service_provider_roles_user_idx
  on public.bridge_service_provider_roles(user_id, organization_id)
  where revoked_at is null;

create table if not exists public.bridge_service_equipment (
  id uuid primary key default gen_random_uuid(),
  provider_organization_id uuid not null references public.bridge_organizations(id) on delete restrict,
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  updated_by text not null references public.bridge_profiles(user_id) on delete restrict,
  category text not null check (category in ('CAMERA','LENS','ACCESSORY','LIGHTING','AUDIO','SUPPORT','OTHER')),
  brand text not null check (length(btrim(brand)) between 1 and 120),
  model text not null check (length(btrim(model)) between 1 and 160),
  description text not null default '' check (length(description) <= 4000),
  mount text,
  specifications jsonb not null default '{}'::jsonb,
  serial_reference text,
  quantity integer not null default 1 check (quantity between 1 and 10000),
  currency char(3) not null default 'INR',
  rental_rate_paise bigint check (rental_rate_paise is null or rental_rate_paise >= 0),
  rental_rate_unit text not null default 'DAY' check (rental_rate_unit in ('HOUR','DAY','WEEK','CUSTOM_QUOTE')),
  listing_status text not null default 'DRAFT' check (listing_status in ('DRAFT','PUBLISHED','UNLISTED','RETIRED')),
  operational_status text not null default 'AVAILABLE' check (operational_status in ('AVAILABLE','MAINTENANCE','UNAVAILABLE')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bridge_service_equipment_provider_status_idx
  on public.bridge_service_equipment(provider_organization_id, listing_status, operational_status, category);

create table if not exists public.bridge_service_equipment_photos (
  id uuid primary key default gen_random_uuid(),
  equipment_id uuid not null references public.bridge_service_equipment(id) on delete restrict,
  object_key text not null unique,
  content_type text not null check (content_type in ('image/jpeg','image/png','image/webp')),
  byte_size bigint not null check (byte_size between 1 and 15728640),
  display_order integer not null default 0 check (display_order >= 0),
  created_by text not null references public.bridge_profiles(user_id) on delete restrict,
  created_at timestamptz not null default now()
);
create index if not exists bridge_service_equipment_photos_item_idx
  on public.bridge_service_equipment_photos(equipment_id, display_order);

create table if not exists public.bridge_service_bookings (
  id uuid primary key default gen_random_uuid(),
  booking_number text not null unique,
  equipment_id uuid not null references public.bridge_service_equipment(id) on delete restrict,
  provider_organization_id uuid not null references public.bridge_organizations(id) on delete restrict,
  customer_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  customer_account_type text not null check (customer_account_type in ('independent_creator','studio','buyer')),
  project_title_id text references public.bridge_titles(id) on delete restrict,
  shoot_location text not null check (length(btrim(shoot_location)) between 2 and 500),
  start_at timestamptz not null,
  end_at timestamptz not null,
  quantity integer not null default 1 check (quantity between 1 and 10000),
  status text not null default 'REQUESTED'
    check (status in ('REQUESTED','ACCEPTED','CONFIRMED','REJECTED','CANCELLED','READY_FOR_PICKUP','HANDED_OVER','RETURN_PENDING','RETURNED','ISSUE_REPORTED','COMPLETED')),
  currency char(3) not null default 'INR',
  quoted_amount_paise bigint check (quoted_amount_paise is null or quoted_amount_paise >= 0),
  price_snapshot jsonb not null default '{}'::jsonb,
  customer_note text not null default '' check (length(customer_note) <= 2000),
  provider_note text not null default '' check (length(provider_note) <= 2000),
  requested_at timestamptz not null default now(),
  confirmed_at timestamptz,
  cancelled_at timestamptz,
  returned_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_at > start_at),
  check (confirmed_at is null or confirmed_at >= requested_at)
);
create index if not exists bridge_service_bookings_customer_idx
  on public.bridge_service_bookings(customer_user_id, created_at desc);
create index if not exists bridge_service_bookings_provider_idx
  on public.bridge_service_bookings(provider_organization_id, status, start_at);
create index if not exists bridge_service_bookings_equipment_window_idx
  on public.bridge_service_bookings(equipment_id, start_at, end_at);

-- Serialize overlapping booking attempts for the same physical equipment.
-- The lock and overlap check execute in the same transaction as insert/update.
create or replace function public.bridge_service_guard_equipment_booking_overlap()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $function$
declare
  v_capacity integer;
  v_listing_status text;
  v_operational_status text;
  v_reserved integer;
begin
  if new.status in ('CONFIRMED','HANDED_OVER','RETURN_PENDING','ISSUE_REPORTED') then
    perform pg_advisory_xact_lock(hashtextextended(new.equipment_id::text, 0));

    select quantity, listing_status, operational_status
      into v_capacity, v_listing_status, v_operational_status
    from public.bridge_service_equipment
    where id = new.equipment_id
    for update;

    if not found then
      raise exception 'Equipment listing was not found';
    end if;

    if new.status = 'CONFIRMED'
       and (v_listing_status <> 'PUBLISHED' or v_operational_status <> 'AVAILABLE') then
      raise exception 'Equipment is not currently available for new confirmation';
    end if;

    select coalesce(sum(b.quantity), 0)::integer
      into v_reserved
    from public.bridge_service_bookings b
    where b.equipment_id = new.equipment_id
      and b.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)
      and b.status in ('CONFIRMED','HANDED_OVER','RETURN_PENDING','ISSUE_REPORTED')
      and tstzrange(b.start_at, b.end_at, '[)') && tstzrange(new.start_at, new.end_at, '[)');

    if v_reserved + new.quantity > v_capacity then
      raise exception 'Equipment quantity is already booked for the requested time window';
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function public.bridge_service_guard_equipment_booking_overlap() from public, anon, authenticated;
drop trigger if exists bridge_service_equipment_booking_overlap on public.bridge_service_bookings;
create trigger bridge_service_equipment_booking_overlap
before insert or update of equipment_id, start_at, end_at, quantity, status
on public.bridge_service_bookings
for each row execute function public.bridge_service_guard_equipment_booking_overlap();

create table if not exists public.bridge_service_booking_events (
  id bigserial primary key,
  booking_id uuid not null references public.bridge_service_bookings(id) on delete restrict,
  from_status text,
  to_status text not null,
  actor_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists bridge_service_booking_events_booking_idx
  on public.bridge_service_booking_events(booking_id, created_at);

create or replace function public.bridge_service_reject_booking_event_mutation()
returns trigger language plpgsql set search_path = pg_catalog, public as $function$
begin
  raise exception 'Service booking event history is append-only';
end;
$function$;
revoke all on function public.bridge_service_reject_booking_event_mutation() from public, anon, authenticated;
drop trigger if exists bridge_service_booking_events_immutable on public.bridge_service_booking_events;
create trigger bridge_service_booking_events_immutable
before update or delete on public.bridge_service_booking_events
for each row execute function public.bridge_service_reject_booking_event_mutation();

-- All marketplace tables are server-only until reviewed server functions and RLS
-- policies are implemented. Never expose direct browser table access.
alter table public.bridge_service_provider_roles enable row level security;
alter table public.bridge_service_equipment enable row level security;
alter table public.bridge_service_equipment_photos enable row level security;
alter table public.bridge_service_bookings enable row level security;
alter table public.bridge_service_booking_events enable row level security;
revoke all privileges on table public.bridge_service_provider_roles from public, anon, authenticated;
revoke all privileges on table public.bridge_service_equipment from public, anon, authenticated;
revoke all privileges on table public.bridge_service_equipment_photos from public, anon, authenticated;
revoke all privileges on table public.bridge_service_bookings from public, anon, authenticated;
revoke all privileges on table public.bridge_service_booking_events from public, anon, authenticated;
grant all privileges on table public.bridge_service_provider_roles to service_role;
grant all privileges on table public.bridge_service_equipment to service_role;
grant all privileges on table public.bridge_service_equipment_photos to service_role;
grant all privileges on table public.bridge_service_bookings to service_role;
grant all privileges on table public.bridge_service_booking_events to service_role;
grant usage, select on sequence public.bridge_service_booking_events_id_seq to service_role;


-- Explicit, revocable assignment of a provider booking to a staff member.
-- Assignment never grants access outside the provider organisation or to DIT footage.
create table if not exists public.bridge_service_booking_assignments (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bridge_service_bookings(id) on delete restrict,
  provider_organization_id uuid not null references public.bridge_organizations(id) on delete restrict,
  assigned_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  assigned_by text not null references public.bridge_profiles(user_id) on delete restrict,
  assigned_at timestamptz not null default now(),
  revoked_at timestamptz,
  check (revoked_at is null or revoked_at >= assigned_at)
);
create unique index if not exists bridge_service_booking_assignments_active_uq
  on public.bridge_service_booking_assignments(booking_id, assigned_user_id)
  where revoked_at is null;
create index if not exists bridge_service_booking_assignments_user_idx
  on public.bridge_service_booking_assignments(provider_organization_id, assigned_user_id)
  where revoked_at is null;
alter table public.bridge_service_booking_assignments enable row level security;
revoke all privileges on table public.bridge_service_booking_assignments from public, anon, authenticated;
grant all privileges on table public.bridge_service_booking_assignments to service_role;


-- DIT access is project-scoped and explicitly approved by the title's Project Owner.
create table if not exists public.bridge_service_dit_project_assignments (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  provider_organization_id uuid not null references public.bridge_organizations(id) on delete restrict,
  assigned_user_id text not null references public.bridge_profiles(user_id) on delete restrict,
  approved_by_project_owner text not null references public.bridge_profiles(user_id) on delete restrict,
  approved_at timestamptz not null default now(),
  revoked_at timestamptz,
  check (revoked_at is null or revoked_at >= approved_at)
);
create unique index if not exists bridge_service_dit_project_assignments_active_uq
  on public.bridge_service_dit_project_assignments(title_id, assigned_user_id)
  where revoked_at is null;
create index if not exists bridge_service_dit_project_assignments_user_idx
  on public.bridge_service_dit_project_assignments(provider_organization_id, assigned_user_id)
  where revoked_at is null;
alter table public.bridge_service_dit_project_assignments enable row level security;
revoke all privileges on table public.bridge_service_dit_project_assignments from public, anon, authenticated;
grant all privileges on table public.bridge_service_dit_project_assignments to service_role;


-- Explicit deny policies document and verify the server-only access boundary.
drop policy if exists deny_anon_authenticated_bridge_service_provider_roles on public.bridge_service_provider_roles;
create policy deny_anon_authenticated_bridge_service_provider_roles
  on public.bridge_service_provider_roles for all to anon, authenticated
  using (false) with check (false);

drop policy if exists deny_anon_authenticated_bridge_service_equipment on public.bridge_service_equipment;
create policy deny_anon_authenticated_bridge_service_equipment
  on public.bridge_service_equipment for all to anon, authenticated
  using (false) with check (false);

drop policy if exists deny_anon_authenticated_bridge_service_equipment_photos on public.bridge_service_equipment_photos;
create policy deny_anon_authenticated_bridge_service_equipment_photos
  on public.bridge_service_equipment_photos for all to anon, authenticated
  using (false) with check (false);

drop policy if exists deny_anon_authenticated_bridge_service_bookings on public.bridge_service_bookings;
create policy deny_anon_authenticated_bridge_service_bookings
  on public.bridge_service_bookings for all to anon, authenticated
  using (false) with check (false);

drop policy if exists deny_anon_authenticated_bridge_service_booking_events on public.bridge_service_booking_events;
create policy deny_anon_authenticated_bridge_service_booking_events
  on public.bridge_service_booking_events for all to anon, authenticated
  using (false) with check (false);

drop policy if exists deny_anon_authenticated_bridge_service_booking_assignments on public.bridge_service_booking_assignments;
create policy deny_anon_authenticated_bridge_service_booking_assignments
  on public.bridge_service_booking_assignments for all to anon, authenticated
  using (false) with check (false);

drop policy if exists deny_anon_authenticated_bridge_service_dit_project_assignments on public.bridge_service_dit_project_assignments;
create policy deny_anon_authenticated_bridge_service_dit_project_assignments
  on public.bridge_service_dit_project_assignments for all to anon, authenticated
  using (false) with check (false);

