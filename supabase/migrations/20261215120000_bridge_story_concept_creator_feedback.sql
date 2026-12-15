-- Separate creator-visible feedback from confidential internal curation notes.
-- This migration is additive and is intended for isolated Preview/CI replay only.
alter table public.bridge_story_concept_submissions
  add column if not exists creator_feedback text;

comment on column public.bridge_story_concept_submissions.creator_feedback is
  'Explicit reviewer feedback approved for the submitting creator; never use admin_notes for owner-facing messages.';
