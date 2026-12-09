-- Finished Film receipts are issued only after the rightful owner completes
-- the declaration, private ownership evidence, verified master and poster.
-- Historical intake rows are drafts until an owner re-submits a complete package.
alter table public.bridge_title_submission_intake
  add column if not exists submission_status text not null default 'DRAFT',
  add column if not exists receipt_reference text;

alter table public.bridge_title_submission_intake
  alter column submitted_at drop not null,
  alter column submitted_at drop default;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.bridge_title_submission_intake'::regclass
      and conname = 'bridge_title_submission_intake_submission_status_check'
  ) then
    alter table public.bridge_title_submission_intake
      add constraint bridge_title_submission_intake_submission_status_check
      check (submission_status in ('DRAFT','SUBMITTED'));
  end if;
end;
$$;

create unique index if not exists bridge_title_submission_receipt_reference_unique
  on public.bridge_title_submission_intake(receipt_reference)
  where receipt_reference is not null;

revoke all on table public.bridge_title_submission_intake from public, anon, authenticated;
grant select, insert, update, delete, references, trigger, truncate
  on table public.bridge_title_submission_intake to service_role;
