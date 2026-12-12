-- Production release: Founder-controlled two-gate rights acknowledgements.
-- Audit-only records. This migration does not approve rights grants, activate
-- licences, alter title lifecycle, or authorize Crayons Loop publication.

begin;

create table if not exists public.bridge_founder_rights_approvals (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  grant_id uuid not null references public.bridge_rights_grants(id) on delete restrict,
  approval_gate text not null check (approval_gate in ('OWNERSHIP','LEGAL_SCOPE')),
  scope_snapshot jsonb not null,
  note text not null check (length(trim(note)) between 8 and 2000),
  approved_by text not null references public.bridge_profiles(user_id) on delete restrict,
  approved_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists bridge_founder_rights_approvals_title_grant_gate_idx
  on public.bridge_founder_rights_approvals(title_id, grant_id, approval_gate, approved_at desc);

alter table public.bridge_founder_rights_approvals enable row level security;
alter table public.bridge_founder_rights_approvals force row level security;

revoke all privileges on table public.bridge_founder_rights_approvals from public, anon, authenticated;
revoke update, delete, truncate on table public.bridge_founder_rights_approvals from service_role;
grant select, insert on table public.bridge_founder_rights_approvals to service_role;
grant all privileges on table public.bridge_founder_rights_approvals to postgres;

create or replace function public.bridge_founder_rights_approvals_append_only()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception 'Founder rights approval records are append-only';
end;
$function$;

revoke all privileges on function public.bridge_founder_rights_approvals_append_only() from public, anon, authenticated;
grant execute on function public.bridge_founder_rights_approvals_append_only() to service_role;

drop trigger if exists bridge_founder_rights_approvals_immutable on public.bridge_founder_rights_approvals;
create trigger bridge_founder_rights_approvals_immutable
before update or delete on public.bridge_founder_rights_approvals
for each row execute function public.bridge_founder_rights_approvals_append_only();

commit;
