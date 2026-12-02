
CREATE OR REPLACE FUNCTION private.bridge_can_read_media_asset(
  p_title_id text,
  p_asset_kind text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
SET row_security TO 'off'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.bridge_titles AS t
    WHERE t.id = p_title_id
      AND (
        t.owner_user_id = private.bridge_current_user_id()
        OR private.bridge_is_internal()
        OR EXISTS (
          SELECT 1
          FROM public.bridge_buyer_title_access AS a
          WHERE a.title_id = t.id
            AND a.buyer_user_id = private.bridge_current_user_id()
            AND a.revoked_at IS NULL
            AND (a.expires_at IS NULL OR a.expires_at > now())
        )
        OR (
          p_asset_kind = ANY (ARRAY[
            'poster','poster_vertical','poster_horizontal','thumbnail',
            'screener','master','trailer','subtitle','subtitle_extra',
            'audio','audio_dub','audio_description',
            'VIDEO','AUDIO','SUBTITLE','ACCESSIBILITY','ARTWORK','PROMO'
          ]::text[])
          AND EXISTS (
            SELECT 1
            FROM public.bridge_profiles AS profile
            JOIN public.bridge_organization_memberships AS membership
              ON membership.user_id = profile.user_id
            JOIN public.bridge_organizations AS organization
              ON organization.id = membership.organization_id
            WHERE profile.user_id = private.bridge_current_user_id()
              AND profile.email_verified = true
              AND membership.organization_id = t.owner_organization_id
              AND membership.status = 'active'
              AND organization.status = 'active'
          )
        )
      )
  );
$function$;

REVOKE ALL ON FUNCTION private.bridge_can_read_media_asset(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.bridge_can_read_media_asset(text, text) TO authenticated, service_role;

DROP POLICY IF EXISTS bridge_assets_title_read ON public.bridge_assets;
CREATE POLICY bridge_assets_title_read
ON public.bridge_assets
FOR SELECT
TO authenticated
USING (
  private.bridge_can_read_media_asset(title_id, kind)
);

DROP POLICY IF EXISTS bridge_asset_versions_title_read ON public.bridge_asset_versions;
CREATE POLICY bridge_asset_versions_title_read
ON public.bridge_asset_versions
FOR SELECT
TO authenticated
USING (
  private.bridge_can_read_media_asset(title_id, asset_group)
);
