-- Free Story / Concept pitching network submissions.
-- Existing PENDING paid records remain pending; no historical row is reclassified.
ALTER TABLE public.bridge_story_concept_submissions
  DROP CONSTRAINT IF EXISTS bridge_story_concept_payment_status_chk;

ALTER TABLE public.bridge_story_concept_submissions
  ADD CONSTRAINT bridge_story_concept_payment_status_chk
  CHECK (payment_status IN ('NOT_REQUIRED', 'PENDING', 'PAID', 'REFUNDED'));

COMMENT ON COLUMN public.bridge_story_concept_submissions.payment_status IS
  'NOT_REQUIRED for free Original Productions Pitching Network submissions; PENDING/PAID/REFUNDED retained for historical paid records and reconciliation.';
