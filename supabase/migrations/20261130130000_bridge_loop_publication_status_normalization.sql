-- Normalize Bridge publication authorization states to the existing
-- database contract. Publication authorization values are uppercase.
begin;

alter table public.bridge_loop_publications
  drop constraint if exists bridge_loop_publications_authorization_status_check;

alter table public.bridge_loop_publications
  add constraint bridge_loop_publications_authorization_status_check
  check (authorization_status in ('HOLD','AUTHORIZED','SUSPENDED','REVOKED','EXPIRED'));

create or replace function private.bridge_guard_rights_grant_activation()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.status = 'VALID' and coalesce(old.status,'') <> 'VALID' then
    perform private.bridge_assert_verified_grant_evidence(new.title_id, new.id);
    if not exists (
      select 1 from public.bridge_legal_cases lc
      where lc.title_id = new.title_id
        and lc.rights_grant_id = new.id
        and lc.status = 'APPROVED'
    ) then
      raise exception 'A matching approved legal case is required before activating a rights grant'
        using errcode = '23514';
    end if;
  elsif old.status = 'VALID' and new.status in ('REVOKED','EXPIRED') then
    update public.bridge_loop_publications
      set authorization_status = 'REVOKED', revoked_at = now(), updated_at = now()
      where rights_grant_id = new.id and authorization_status = 'AUTHORIZED';
  end if;
  return new;
end;
$function$;

create or replace function private.bridge_guard_loop_publication_authorization()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.authorization_status = 'AUTHORIZED' then
    if new.rights_grant_id is null then
      raise exception 'Loop publication requires an exact Bridge rights grant'
        using errcode = '23514';
    end if;
    perform private.bridge_assert_verified_grant_evidence(new.bridge_title_id, new.rights_grant_id);
    if not exists (
      select 1
      from public.bridge_rights_grants g
      join public.bridge_legal_cases lc
        on lc.title_id = g.title_id
       and lc.rights_grant_id = g.id
       and lc.status = 'APPROVED'
      where g.id = new.rights_grant_id
        and g.title_id = new.bridge_title_id
        and g.status = 'VALID'
    ) then
      raise exception 'Loop publication requires a currently valid grant and approved legal case'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;

revoke all on function private.bridge_guard_rights_grant_activation() from public;
revoke all on function private.bridge_guard_loop_publication_authorization() from public;

commit;
