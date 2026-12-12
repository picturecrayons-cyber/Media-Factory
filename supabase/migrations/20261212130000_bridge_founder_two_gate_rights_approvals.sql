-- Founder-controlled two-gate rights acknowledgement.
-- Append-only audit records only: this migration does not approve grants,
-- activate licences, alter title lifecycle, or authorize Loop publication.

create table if not exists public.bridge_founder_rights_approvals (
  id uuid primary key default gen_random_uuid(),
  title_id text not null references public.bridge_titles(id) on delete restrict,
  grant_id uuid not null references public.bridge_rights_grants(id) on delete restrict,
  approval_gate text not null check (approval_gate in ('OWNERSHIP','LEGAL_SCOPE')),
  scope_snapshot jsonb not null,
  note text not null check (length(trim(note)) >= 8 and length(trim(note)) <= 2000),
  approved_by text not null references public.bridge_profiles(user_id) on delete restrict,
  approved_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists bridge_founder_rights_approvals_title_grant_gate_idx
  on public.bridge_founder_rights_approvals(title_id,grant_id,approval_gate,approved_at desc);

alter table public.bridge_founder_rights_approvals enable row level security;
revoke all on table public.bridge_founder_rights_approvals from public,anon,authenticated;
grant select,insert on table public.bridge_founder_rights_approvals to service_role;

create or replace function public.bridge_founder_rights_approvals_append_only()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $function$
begin
  raise exception 'Founder rights approval records are append-only';
end;
$function$;

drop trigger if exists bridge_founder_rights_approvals_immutable on public.bridge_founder_rights_approvals;
create trigger bridge_founder_rights_approvals_immutable
before update or delete on public.bridge_founder_rights_approvals
for each row execute function public.bridge_founder_rights_approvals_append_only();

revoke all on function public.bridge_founder_rights_approvals_append_only() from public,anon,authenticated;
grant execute on function public.bridge_founder_rights_approvals_append_only() to service_role;
