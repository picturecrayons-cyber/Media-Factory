-- External TVOD settlement evidence is append-only and remains unverified until independent reconciliation.
create table if not exists public.bridge_tvod_settlement_evidence (
  id uuid primary key default gen_random_uuid(),
  snapshot_id uuid not null references public.bridge_tvod_reconciliation_snapshots(id) on delete restrict,
  title_id text not null references public.bridge_titles(id) on delete restrict,
  provider text not null check (provider in ('RAZORPAY','BANK','OTHER')),
  external_reference text not null check (length(trim(external_reference)) between 1 and 200),
  amount_paise bigint not null check (amount_paise >= 0),
  currency text not null default 'INR' check (currency = 'INR'),
  settled_at timestamptz not null,
  evidence_document_id text not null references public.bridge_creator_documents(id) on delete restrict,
  notes text,
  status text not null default 'UNVERIFIED' check (status = 'UNVERIFIED'),
  created_by text not null,
  created_at timestamptz not null default now(),
  unique (snapshot_id, external_reference, evidence_document_id)
);
create index if not exists bridge_tvod_settlement_evidence_snapshot_idx
  on public.bridge_tvod_settlement_evidence(snapshot_id, created_at desc);
alter table public.bridge_tvod_settlement_evidence enable row level security;
revoke all privileges on table public.bridge_tvod_settlement_evidence from public, anon, authenticated;
revoke update, delete, truncate on table public.bridge_tvod_settlement_evidence from service_role;
grant select, insert on table public.bridge_tvod_settlement_evidence to service_role;
grant all privileges on table public.bridge_tvod_settlement_evidence to postgres;

create or replace function public.bridge_prevent_tvod_settlement_evidence_mutation()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception 'TVOD settlement evidence is immutable';
end;
$function$;
drop trigger if exists bridge_tvod_settlement_evidence_immutable on public.bridge_tvod_settlement_evidence;
create trigger bridge_tvod_settlement_evidence_immutable
before update or delete on public.bridge_tvod_settlement_evidence
for each row execute function public.bridge_prevent_tvod_settlement_evidence_mutation();
