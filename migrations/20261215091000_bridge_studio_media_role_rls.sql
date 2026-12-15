-- Enforce active organization membership and Studio role boundaries for media reads.
create or replace function private.bridge_can_read_media_asset(
  p_title_id text,
  p_asset_kind text
)
returns boolean
language sql
stable
security definer
set search_path to ''
set row_security to 'off'
as $function$
  select exists (
    select 1
    from public.bridge_titles as t
    where t.id = p_title_id
      and (
        (
          t.owner_account_type = 'independent_creator'
          and t.owner_user_id = private.bridge_current_user_id()
        )
        or private.bridge_is_internal()
        or exists (
          select 1
          from public.bridge_buyer_title_access as a
          where a.title_id = t.id
            and a.buyer_user_id = private.bridge_current_user_id()
            and a.revoked_at is null
            and (a.expires_at is null or a.expires_at > now())
        )
        or (
          t.owner_account_type = 'studio'
          and p_asset_kind = any (array[
            'poster','poster_vertical','poster_horizontal','thumbnail',
            'screener','master','trailer','subtitle','subtitle_extra',
            'audio','audio_dub','audio_description',
            'VIDEO','AUDIO','SUBTITLE','ACCESSIBILITY','ARTWORK','PROMO'
          ]::text[])
          and exists (
            select 1
            from public.bridge_profiles as profile
            join public.bridge_organization_memberships as membership
              on membership.user_id = profile.user_id
            join public.bridge_organizations as organization
              on organization.id = membership.organization_id
            where profile.user_id = private.bridge_current_user_id()
              and profile.email_verified = true
              and profile.account_type = 'studio'
              and membership.organization_id = t.owner_organization_id
              and membership.status = 'active'
              and membership.membership_role in (
                'owner','admin','producer','dit','project_member','member'
              )
              and organization.status = 'active'
          )
        )
        or (
          t.owner_account_type = 'studio'
          and p_asset_kind = any (array[
            'poster','poster_vertical','poster_horizontal','thumbnail',
            'ARTWORK','PROMO'
          ]::text[])
          and exists (
            select 1
            from public.bridge_profiles as profile
            join public.bridge_organization_memberships as membership
              on membership.user_id = profile.user_id
            join public.bridge_organizations as organization
              on organization.id = membership.organization_id
            where profile.user_id = private.bridge_current_user_id()
              and profile.email_verified = true
              and profile.account_type = 'studio'
              and membership.organization_id = t.owner_organization_id
              and membership.status = 'active'
              and membership.membership_role = 'read_only'
              and organization.status = 'active'
          )
        )
      )
  );
$function$;

revoke all on function private.bridge_can_read_media_asset(text, text) from public, anon;
grant execute on function private.bridge_can_read_media_asset(text, text) to authenticated, service_role;

drop policy if exists bridge_assets_title_read on public.bridge_assets;
create policy bridge_assets_title_read
on public.bridge_assets
for select
to authenticated
using (private.bridge_can_read_media_asset(title_id, kind));

drop policy if exists bridge_asset_versions_title_read on public.bridge_asset_versions;
create policy bridge_asset_versions_title_read
on public.bridge_asset_versions
for select
to authenticated
using (private.bridge_can_read_media_asset(title_id, asset_group));
