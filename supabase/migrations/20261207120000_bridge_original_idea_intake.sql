-- Add a distinct idea-only intake category without creating a parallel submission system.
-- Existing Story / Concept records remain unchanged; existing rows are explicitly unconfirmed.
ALTER TABLE public.bridge_titles
  DROP CONSTRAINT IF EXISTS bridge_titles_submission_type_check;

ALTER TABLE public.bridge_titles
  ADD CONSTRAINT bridge_titles_submission_type_check
  CHECK (submission_type IN ('finished_film', 'story_concept', 'original_idea'));

COMMENT ON COLUMN public.bridge_titles.submission_type IS
  'finished_film = completed film intake; story_concept = story/synopsis curation; original_idea = idea-only intake.';

ALTER TABLE public.bridge_story_concept_submissions
  ADD COLUMN IF NOT EXISTS idea_description text,
  ADD COLUMN IF NOT EXISTS submitter_authority_confirmed boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.bridge_story_concept_submissions.idea_description IS
  'Idea-only description for original_idea submissions; not a screenplay or synopsis requirement.';
COMMENT ON COLUMN public.bridge_story_concept_submissions.submitter_authority_confirmed IS
  'Submitter attests they created the idea or are authorized to submit it; does not establish ownership or rights clearance.';
