alter table public.bridge_title_evidence_requirements
  add column if not exists owner_correction_note text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.bridge_title_evidence_requirements'::regclass
      and conname = 'bridge_title_evidence_requirements_owner_correction_note_check'
  ) then
    alter table public.bridge_title_evidence_requirements
      add constraint bridge_title_evidence_requirements_owner_correction_note_check
      check (owner_correction_note is null or length(trim(owner_correction_note)) <= 1000);
  end if;
end;
$$;
