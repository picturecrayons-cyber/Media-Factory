CREATE OR REPLACE VIEW public.loop_my_rentals
WITH (security_invoker = true)
AS
SELECT
  e.id,
  t.title,
  e.access_type,
  e.purchased_at,
  e.expires_at,
  e.status
FROM public.loop_user_tvod_entitlements AS e
JOIN public.loop_titles AS t ON t.id = e.title_id
WHERE auth.uid() IS NOT NULL
  AND e.user_id = auth.uid();

CREATE OR REPLACE VIEW public.loop_my_billing
WITH (security_invoker = true)
AS
SELECT
  p.id,
  COALESCE(t.title, 'Film rental'::text) AS title,
  CASE
    WHEN p.status = 'refunded'::text THEN 'refunded'::text
    ELSE 'paid'::text
  END AS status,
  NULLIF(p.payload ->> 'purchased_at'::text, ''::text)::timestamp with time zone AS purchased_at,
  p.received_at
FROM public.loop_payment_events AS p
LEFT JOIN public.loop_titles AS t
  ON t.id::text = p.payload ->> 'title_id'::text
WHERE auth.uid() IS NOT NULL
  AND p.user_id = auth.uid()
  AND p.event_name = 'tvod_fulfilled'::text
  AND p.status = ANY (ARRAY['processed'::text, 'refunded'::text]);