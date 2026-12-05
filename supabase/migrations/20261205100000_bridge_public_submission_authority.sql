-- Authoritative server-side submission identity and declaration evidence.
-- Historical rows remain nullable because their original submitter/declaration version
-- cannot be reconstructed safely. New inserts are enforced by the trigger below.
alter table public.bridge_title_submission_intake
  add column if not exists submitted_by text,
  add column if not exists declaration_version text;

create or replace function public.bridge_submission_intake_enforce_authority()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if nullif(btrim(new.submitted_by), '') is null then
      raise exception 'submitted_by must be derived from the authenticated server actor';
    end if;
    if nullif(btrim(new.declaration_version), '') is null then
      raise exception 'declaration_version is required';
    end if;
    -- Ignore any timestamp supplied by an application/client. PostgreSQL owns this value.
    new.submitted_at := clock_timestamp();
    new.updated_at := new.submitted_at;
  else
    if new.submitted_at is distinct from old.submitted_at
      or new.submitted_by is distinct from old.submitted_by
      or new.declaration_version is distinct from old.declaration_version then
      raise exception 'submission authority metadata is immutable';
    end if;
    new.updated_at := clock_timestamp();
  end if;
  return new;
end;
$$;

drop trigger if exists bridge_submission_intake_authority_guard on public.bridge_title_submission_intake;
create trigger bridge_submission_intake_authority_guard
before insert or update on public.bridge_title_submission_intake
for each row execute function public.bridge_submission_intake_enforce_authority();
