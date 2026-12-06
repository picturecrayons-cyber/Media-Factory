-- Keep the verified Bridge/Auth identity-link table server-only.
-- Browser-role self-read policies must use the SECURITY DEFINER identity helper,
-- not query bridge_loop_identity_links directly (which is intentionally revoked).
REVOKE ALL ON TABLE public.bridge_loop_identity_links FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS bridge_profiles_self_select ON public.bridge_profiles;
CREATE POLICY bridge_profiles_self_select
  ON public.bridge_profiles
  FOR SELECT
  TO authenticated
  USING (user_id = bridge_private.current_user_id());

DROP POLICY IF EXISTS bridge_buyer_title_access_self_select ON public.bridge_buyer_title_access;
CREATE POLICY bridge_buyer_title_access_self_select
  ON public.bridge_buyer_title_access
  FOR SELECT
  TO authenticated
  USING (buyer_user_id = bridge_private.current_user_id());
