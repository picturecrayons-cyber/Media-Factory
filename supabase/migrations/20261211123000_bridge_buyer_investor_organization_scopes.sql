-- Organization-level access for Buyer deals and Investor agreements.
-- Membership is resolved server-side; browser clients remain denied direct table access.
begin;

alter table public.bridge_deals
  add column if not exists buyer_organization_id uuid
  references public.bridge_organizations(id) on delete restrict;

create index if not exists bridge_deals_buyer_organization_idx
  on public.bridge_deals (buyer_organization_id, updated_at desc)
  where buyer_organization_id is not null;

alter table public.bridge_investment_agreements
  add column if not exists investor_organization_id uuid
  references public.bridge_organizations(id) on delete restrict;

create index if not exists bridge_investment_agreements_investor_org_idx
  on public.bridge_investment_agreements (investor_organization_id, status, effective_from)
  where investor_organization_id is not null;

alter table public.bridge_title_investors
  add column if not exists investor_organization_id uuid
  references public.bridge_organizations(id) on delete restrict;

create index if not exists bridge_title_investors_investor_org_idx
  on public.bridge_title_investors (investor_organization_id, title_id)
  where investor_organization_id is not null;

comment on column public.bridge_deals.buyer_organization_id is
  'Buyer tenant owning this deal; access requires an active Buyer organization membership.';
comment on column public.bridge_investment_agreements.investor_organization_id is
  'Investor tenant party to this specific agreement; access requires active Investor organization membership.';
comment on column public.bridge_title_investors.investor_organization_id is
  'Investor tenant associated with this title-level investment record; does not grant access to unrelated agreements.';

-- Sensitive deal and investment tables are server-only. Restrictive policies
-- remain effective even if another permissive policy is added in the future.
alter table public.bridge_deals enable row level security;
alter table public.bridge_investment_agreements enable row level security;
alter table public.bridge_title_investors enable row level security;

do $tenant_scope$ 
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'bridge_deals'
      and policyname = 'bridge_four_segment_deny_browser'
  ) then
    create policy bridge_four_segment_deny_browser on public.bridge_deals
      as restrictive for all to anon, authenticated using (false) with check (false);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'bridge_investment_agreements'
      and policyname = 'bridge_four_segment_deny_browser'
  ) then
    create policy bridge_four_segment_deny_browser on public.bridge_investment_agreements
      as restrictive for all to anon, authenticated using (false) with check (false);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'bridge_title_investors'
      and policyname = 'bridge_four_segment_deny_browser'
  ) then
    create policy bridge_four_segment_deny_browser on public.bridge_title_investors
      as restrictive for all to anon, authenticated using (false) with check (false);
  end if;
end $tenant_scope$;

revoke all privileges on table public.bridge_deals from public, anon, authenticated;
revoke all privileges on table public.bridge_investment_agreements from public, anon, authenticated;
revoke all privileges on table public.bridge_title_investors from public, anon, authenticated;

commit;
