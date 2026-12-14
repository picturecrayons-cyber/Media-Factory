-- Creator-to-Buyer Marketplace foundation.
-- Listings are a separate commercial surface; they do not grant rights,
-- buyer title access, licenses, payments, or Loop publication.
CREATE TABLE IF NOT EXISTS public.bridge_creator_film_listings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title_id TEXT NOT NULL REFERENCES public.bridge_titles(id) ON DELETE RESTRICT,
  creator_user_id TEXT NOT NULL REFERENCES public.bridge_profiles(user_id) ON DELETE RESTRICT,
  headline TEXT NOT NULL CHECK (char_length(btrim(headline)) BETWEEN 3 AND 180),
  description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 5000),
  listing_status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (listing_status IN ('DRAFT','SUBMITTED','IN_REVIEW','CHANGES_REQUESTED','APPROVED','REJECTED','WITHDRAWN')),
  moderation_note TEXT,
  reviewed_by TEXT REFERENCES public.bridge_profiles(user_id) ON DELETE RESTRICT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (title_id, creator_user_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_creator_film_listings_one_offer_per_title
  ON public.bridge_creator_film_listings(title_id);
CREATE INDEX IF NOT EXISTS idx_creator_film_listings_creator
  ON public.bridge_creator_film_listings(creator_user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_creator_film_listings_public
  ON public.bridge_creator_film_listings(listing_status, updated_at DESC)
  WHERE listing_status = 'APPROVED';

CREATE TABLE IF NOT EXISTS public.bridge_creator_service_listings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_user_id TEXT NOT NULL REFERENCES public.bridge_profiles(user_id) ON DELETE RESTRICT,
  category TEXT NOT NULL CHECK (category IN
    ('PRODUCTION','POST_PRODUCTION','DUBBING','SUBTITLING','DISTRIBUTION','MARKETING','OTHER')),
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 180),
  description TEXT NOT NULL CHECK (char_length(btrim(description)) BETWEEN 20 AND 5000),
  languages TEXT[] NOT NULL DEFAULT '{}',
  territories TEXT[] NOT NULL DEFAULT '{}',
  indicative_price NUMERIC(12,2) CHECK (indicative_price IS NULL OR indicative_price >= 0),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (currency ~ '^[A-Z]{3}$'),
  availability_note TEXT,
  listing_status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (listing_status IN ('DRAFT','SUBMITTED','IN_REVIEW','CHANGES_REQUESTED','APPROVED','REJECTED','WITHDRAWN')),
  moderation_note TEXT,
  reviewed_by TEXT REFERENCES public.bridge_profiles(user_id) ON DELETE RESTRICT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_creator_service_listings_creator
  ON public.bridge_creator_service_listings(creator_user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_creator_service_listings_public
  ON public.bridge_creator_service_listings(listing_status, category, updated_at DESC)
  WHERE listing_status = 'APPROVED';

CREATE TABLE IF NOT EXISTS public.bridge_marketplace_enquiries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_user_id TEXT NOT NULL REFERENCES public.bridge_profiles(user_id) ON DELETE RESTRICT,
  film_listing_id UUID REFERENCES public.bridge_creator_film_listings(id) ON DELETE RESTRICT,
  service_listing_id UUID REFERENCES public.bridge_creator_service_listings(id) ON DELETE RESTRICT,
  subject TEXT NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 3 AND 180),
  message TEXT NOT NULL CHECK (char_length(btrim(message)) BETWEEN 10 AND 5000),
  enquiry_status TEXT NOT NULL DEFAULT 'SUBMITTED'
    CHECK (enquiry_status IN ('SUBMITTED','ACKNOWLEDGED','IN_DISCUSSION','QUOTE_ISSUED','ACCEPTED','DECLINED','CLOSED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(film_listing_id, service_listing_id) = 1)
);
CREATE INDEX IF NOT EXISTS idx_marketplace_enquiries_buyer
  ON public.bridge_marketplace_enquiries(buyer_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.bridge_marketplace_quotations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enquiry_id UUID NOT NULL REFERENCES public.bridge_marketplace_enquiries(id) ON DELETE RESTRICT,
  issuer_user_id TEXT NOT NULL REFERENCES public.bridge_profiles(user_id) ON DELETE RESTRICT,
  amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (currency ~ '^[A-Z]{3}$'),
  terms TEXT NOT NULL CHECK (char_length(btrim(terms)) BETWEEN 10 AND 5000),
  valid_until TIMESTAMPTZ,
  quotation_status TEXT NOT NULL DEFAULT 'ISSUED'
    CHECK (quotation_status IN ('DRAFT','ISSUED','ACCEPTED','DECLINED','EXPIRED','SUPERSEDED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_marketplace_quotes_enquiry
  ON public.bridge_marketplace_quotations(enquiry_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.bridge_marketplace_deal_events (
  id BIGSERIAL PRIMARY KEY,
  enquiry_id UUID NOT NULL REFERENCES public.bridge_marketplace_enquiries(id) ON DELETE RESTRICT,
  actor_user_id TEXT NOT NULL REFERENCES public.bridge_profiles(user_id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK (char_length(btrim(event_type)) BETWEEN 3 AND 80),
  note TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_marketplace_deal_events_enquiry
  ON public.bridge_marketplace_deal_events(enquiry_id, created_at);

-- Server-only access: all reads and writes are performed through authenticated
-- server functions which enforce creator/buyer/admin scopes and write audit logs.
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'bridge_creator_film_listings',
    'bridge_creator_service_listings',
    'bridge_marketplace_enquiries',
    'bridge_marketplace_quotations',
    'bridge_marketplace_deal_events'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM public, anon, authenticated', t);
  END LOOP;
END $$;


GRANT ALL ON TABLE public.bridge_creator_film_listings, public.bridge_creator_service_listings,
  public.bridge_marketplace_enquiries, public.bridge_marketplace_quotations TO service_role;
GRANT SELECT, INSERT ON TABLE public.bridge_marketplace_deal_events TO service_role;
REVOKE UPDATE, DELETE ON TABLE public.bridge_marketplace_deal_events FROM service_role;
GRANT USAGE, SELECT ON SEQUENCE public.bridge_marketplace_deal_events_id_seq TO service_role;

CREATE OR REPLACE FUNCTION public.bridge_marketplace_deal_events_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $function$
BEGIN
  RAISE EXCEPTION 'Marketplace Deal Room events are append-only';
END;
$function$;

DROP TRIGGER IF EXISTS bridge_marketplace_deal_events_immutable ON public.bridge_marketplace_deal_events;
CREATE TRIGGER bridge_marketplace_deal_events_immutable
BEFORE UPDATE OR DELETE ON public.bridge_marketplace_deal_events
FOR EACH ROW EXECUTE FUNCTION public.bridge_marketplace_deal_events_append_only();

REVOKE ALL ON FUNCTION public.bridge_marketplace_deal_events_append_only() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bridge_marketplace_deal_events_append_only() TO service_role;

COMMENT ON TABLE public.bridge_creator_film_listings IS
  'Creator marketplace offers for existing Bridge titles. Approval is not a rights grant, license, buyer access, or Loop publication.';
COMMENT ON TABLE public.bridge_creator_service_listings IS
  'Creator-owned service offers, separate from the Crayons service catalog.';
COMMENT ON TABLE public.bridge_marketplace_enquiries IS
  'Buyer enquiries against approved creator listings; enquiry is not buyer title access or a license.';
COMMENT ON TABLE public.bridge_marketplace_quotations IS
  'Negotiated commercial quotations; acceptance alone is not an executed rights license or payment.';
COMMENT ON TABLE public.bridge_marketplace_deal_events IS
  'Append-only marketplace negotiation and deal-room event history.';
