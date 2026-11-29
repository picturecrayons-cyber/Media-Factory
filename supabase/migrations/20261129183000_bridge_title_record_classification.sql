-- Add an explicit, non-inferential classification for Bridge title records.
-- Existing records are left UNCLASSIFIED; no title is auto-marked as TEST.
ALTER TABLE public.bridge_titles
  ADD COLUMN IF NOT EXISTS record_classification text NOT NULL DEFAULT 'UNCLASSIFIED';

ALTER TABLE public.bridge_titles
  ALTER COLUMN record_classification SET DEFAULT 'UNCLASSIFIED';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.bridge_titles'::regclass
      AND conname = 'bridge_titles_record_classification_check'
  ) THEN
    ALTER TABLE public.bridge_titles
      ADD CONSTRAINT bridge_titles_record_classification_check
      CHECK (record_classification IN ('PRODUCTION', 'TEST', 'LEGACY', 'UNCLASSIFIED'));
  END IF;
END
$$;
