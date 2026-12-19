-- Buyer and Investor account-level approval gates. Additive; no existing role or rights records are changed.
alter table public.bridge_profiles
  add column if not exists account_approval_status text;

update public.bridge_profiles
set account_approval_status = case
  when account_type in ('buyer', 'investor') then 'PENDING'
  else 'APPROVED'
end
where account_approval_status is null;

alter table public.bridge_profiles
  alter column account_approval_status set default 'APPROVED',
  alter column account_approval_status set not null;

alter table public.bridge_profiles
  drop constraint if exists bridge_profiles_account_approval_status_check;
alter table public.bridge_profiles
  add constraint bridge_profiles_account_approval_status_check
  check (account_approval_status in ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'));

create index if not exists bridge_profiles_account_approval_queue_idx
  on public.bridge_profiles (account_type, account_approval_status, created_at)
  where account_type in ('buyer', 'investor');

-- Preserve the canonical profile table's existing RLS and grants.
