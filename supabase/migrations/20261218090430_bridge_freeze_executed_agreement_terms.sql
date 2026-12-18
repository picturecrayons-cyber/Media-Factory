-- Preserve signed master agreements and owner-accepted title schedules as immutable evidence.
-- Status transitions may revoke/expire a record; commercial terms and evidence cannot be rewritten.
-- No existing rows are deleted or updated by this migration.

create or replace function private.bridge_guard_master_agreement_immutable_terms()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Master agreements cannot be hard-deleted; use an audited status transition';
  end if;

  if row(
    new.owner_user_id,new.owner_organization_id,new.agreement_reference,new.agreement_version,
    new.executed_document_id,new.executed_document_reference,new.signed_at,new.effective_at,
    new.expires_at,new.created_by
  ) is distinct from row(
    old.owner_user_id,old.owner_organization_id,old.agreement_reference,old.agreement_version,
    old.executed_document_id,old.executed_document_reference,old.signed_at,old.effective_at,
    old.expires_at,old.created_by
  ) then
    raise exception 'Executed master agreement terms and evidence are immutable';
  end if;

  if old.status in ('EXPIRED','REVOKED','REJECTED') and new.status is distinct from old.status then
    raise exception 'A terminal master agreement status cannot be reversed';
  end if;

  return new;
end;
$$;

create or replace function private.bridge_guard_master_agreement_schedule_immutable_terms()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Title agreement schedules cannot be hard-deleted; use an audited status transition';
  end if;

  if new.owner_accepted_at is not null
     or new.legal_reviewed_at is not null
     or old.owner_accepted_at is not null
     or old.legal_reviewed_at is not null
     or old.status in ('OWNER_ACCEPTED','LEGAL_APPROVED','ACTIVE','EXPIRED','REVOKED','REJECTED') then
    if row(
      new.master_agreement_id,new.title_id,new.owner_user_id,new.owner_organization_id,
      new.schedule_reference,new.schedule_version,new.executed_document_id,new.executed_document_reference,
      new.rights_scope,new.territories,new.languages,new.media,new.exclusivity,
      new.rights_holder_share_percent,new.loop_share_percent,new.effective_at,new.expires_at,
      new.ownership_evidence_document_id
    ) is distinct from row(
      old.master_agreement_id,old.title_id,old.owner_user_id,old.owner_organization_id,
      old.schedule_reference,old.schedule_version,old.executed_document_id,old.executed_document_reference,
      old.rights_scope,old.territories,old.languages,old.media,old.exclusivity,
      old.rights_holder_share_percent,old.loop_share_percent,old.effective_at,old.expires_at,
      old.ownership_evidence_document_id
    ) then
      raise exception 'Owner-accepted title agreement schedule terms and evidence are immutable';
    end if;

    if old.owner_accepted_at is not null and (
      new.owner_accepted_at is distinct from old.owner_accepted_at or
      new.owner_accepted_by is distinct from old.owner_accepted_by
    ) then
      raise exception 'Owner acceptance evidence is immutable';
    end if;

    if old.legal_reviewed_at is not null and (
      new.legal_reviewed_at is distinct from old.legal_reviewed_at or
      new.legal_reviewed_by is distinct from old.legal_reviewed_by or
      new.legal_review_note is distinct from old.legal_review_note
    ) then
      raise exception 'Independent Legal review evidence is immutable';
    end if;
  end if;

  if old.status in ('EXPIRED','REVOKED','REJECTED') and new.status is distinct from old.status then
    raise exception 'A terminal title agreement schedule status cannot be reversed';
  end if;

  return new;
end;
$$;

revoke all on function private.bridge_guard_master_agreement_immutable_terms() from public, anon, authenticated;
revoke all on function private.bridge_guard_master_agreement_schedule_immutable_terms() from public, anon, authenticated;

drop trigger if exists bridge_master_agreements_immutable_terms on public.bridge_master_agreements;
create trigger bridge_master_agreements_immutable_terms
before update or delete on public.bridge_master_agreements
for each row execute function private.bridge_guard_master_agreement_immutable_terms();

drop trigger if exists bridge_master_agreement_schedules_immutable_terms on public.bridge_master_agreement_schedules;
create trigger bridge_master_agreement_schedules_immutable_terms
before update or delete on public.bridge_master_agreement_schedules
for each row execute function private.bridge_guard_master_agreement_schedule_immutable_terms();
