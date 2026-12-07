-- Bind master agreements and title schedules to independently verified private evidence.
alter table public.bridge_master_agreement_schedules
  add column if not exists ownership_evidence_document_id text;

alter table public.bridge_master_agreement_schedules
  alter column ownership_evidence_document_id set not null;

create index if not exists bridge_master_agreement_schedules_ownership_evidence_idx
  on public.bridge_master_agreement_schedules(ownership_evidence_document_id);
