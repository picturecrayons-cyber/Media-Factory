-- Non-binding Investor Desk interest. No financial offer, commitment, ownership,
-- investment amount, return, payment, or title-license fields are represented here.
CREATE TABLE IF NOT EXISTS public.bridge_investor_project_interests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  investor_user_id TEXT NOT NULL REFERENCES public.bridge_profiles(user_id) ON DELETE RESTRICT,
  film_listing_id UUID NOT NULL REFERENCES public.bridge_creator_film_listings(id) ON DELETE RESTRICT,
  message TEXT NOT NULL CHECK (char_length(btrim(message)) BETWEEN 10 AND 3000),
  interest_status TEXT NOT NULL DEFAULT 'SUBMITTED'
    CHECK (interest_status IN ('SUBMITTED','UNDER_REVIEW','CONTACT_REQUESTED','DECLINED','WITHDRAWN')),
  reviewed_by TEXT REFERENCES public.bridge_profiles(user_id) ON DELETE RESTRICT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_investor_project_interest_active
  ON public.bridge_investor_project_interests(investor_user_id, film_listing_id)
  WHERE interest_status IN ('SUBMITTED','UNDER_REVIEW','CONTACT_REQUESTED');

CREATE INDEX IF NOT EXISTS idx_investor_project_interest_listing
  ON public.bridge_investor_project_interests(film_listing_id, created_at DESC);

ALTER TABLE public.bridge_investor_project_interests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.bridge_investor_project_interests FROM public, anon, authenticated;


GRANT ALL ON TABLE public.bridge_investor_project_interests TO service_role;

COMMENT ON TABLE public.bridge_investor_project_interests IS
  'Non-binding investor expressions of interest in approved creator film listings. Not an offer, investment commitment, payment, ownership interest, investor mapping, or license.';
