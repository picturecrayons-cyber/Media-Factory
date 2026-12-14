-- Align the isolated Testing Loop schema with the canonical Bridge publication contract.
-- This migration only renames legacy boolean flags; it does not create or publish titles.
DO $migration$
BEGIN
  IF to_regclass('public.loop_titles') IS NULL THEN
    RAISE EXCEPTION 'Expected public.loop_titles table is missing; aborting';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='loop_titles' AND column_name='is_listed'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='loop_titles' AND column_name='listed'
  ) THEN
    ALTER TABLE public.loop_titles RENAME COLUMN is_listed TO listed;
  ELSIF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='loop_titles' AND column_name='listed'
  ) THEN
    RAISE EXCEPTION 'Neither expected listed nor legacy is_listed column exists; aborting';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='loop_titles' AND column_name='is_published'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='loop_titles' AND column_name='published'
  ) THEN
    ALTER TABLE public.loop_titles RENAME COLUMN is_published TO published;
  ELSIF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='loop_titles' AND column_name='published'
  ) THEN
    RAISE EXCEPTION 'Neither expected published nor legacy is_published column exists; aborting';
  END IF;
END
$migration$;

COMMENT ON COLUMN public.loop_titles.listed IS 'Canonical listing flag used by Bridge and Loop publication control plane.';
COMMENT ON COLUMN public.loop_titles.published IS 'Canonical publication flag used by Bridge and Loop publication control plane.';
