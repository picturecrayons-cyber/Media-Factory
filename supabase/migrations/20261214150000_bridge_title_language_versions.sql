-- Same-film language-version relationships. This is not duplicate-title merging.
-- Rights, ownership, assets, buyer access, licensing and Loop publication remain independent.
create table if not exists public.bridge_title_relationships (
  id bigserial primary key,
  original_title_id text not null references public.bridge_titles(id) on delete restrict,
  version_title_id text not null references public.bridge_titles(id) on delete restrict,
  relationship_type text not null check (relationship_type = 'SAME_FILM_LANGUAGE_VERSION'),
  original_language text not null,
  version_language text not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  constraint bridge_title_relationships_not_self check (original_title_id <> version_title_id),
  constraint bridge_title_relationships_languages_differ check (original_language <> version_language),
  constraint bridge_title_relationships_pair_unique unique (original_title_id, version_title_id),
  constraint bridge_title_relationships_version_unique unique (version_title_id)
);

create index if not exists bridge_title_relationships_original_idx
  on public.bridge_title_relationships(original_title_id);

create or replace function public.bridge_validate_title_language_relationship()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  original_row public.bridge_titles%rowtype;
  version_row public.bridge_titles%rowtype;
  cycle_found boolean;
begin
  select * into original_row from public.bridge_titles where id = new.original_title_id;
  select * into version_row from public.bridge_titles where id = new.version_title_id;

  if original_row.id is null or version_row.id is null then
    raise exception 'Both related title records must exist';
  end if;
  if original_row.owner_user_id is distinct from version_row.owner_user_id
     or original_row.owner_account_type is distinct from version_row.owner_account_type
     or original_row.owner_organization_id is distinct from version_row.owner_organization_id then
    raise exception 'Language versions must have identical ownership';
  end if;
  if original_row.language = version_row.language then
    raise exception 'Language versions must have different catalogue languages';
  end if;
  if coalesce(version_row.original_language, original_row.language) <> original_row.language then
    raise exception 'Version original-language metadata does not match original title language';
  end if;
  if new.original_language <> original_row.language or new.version_language <> version_row.language then
    raise exception 'Relationship language metadata must match the canonical title records';
  end if;

  with recursive descendants(title_id) as (
    select version_title_id from public.bridge_title_relationships
      where original_title_id = new.version_title_id
    union
    select r.version_title_id
    from public.bridge_title_relationships r
    join descendants d on r.original_title_id = d.title_id
  )
  select exists(select 1 from descendants where title_id = new.original_title_id) into cycle_found;
  if cycle_found then
    raise exception 'Language-version relationship would create a cycle';
  end if;
  return new;
end;
$$;

drop trigger if exists bridge_title_relationships_validate on public.bridge_title_relationships;
create trigger bridge_title_relationships_validate
before insert or update on public.bridge_title_relationships
for each row execute function public.bridge_validate_title_language_relationship();

alter table public.bridge_title_relationships enable row level security;
revoke all on public.bridge_title_relationships from anon, authenticated;
revoke all on function public.bridge_validate_title_language_relationship() from public;

comment on table public.bridge_title_relationships is
  'Same-film language-version links only. Does not transfer ownership, assets, rights, licenses, buyer/investor access, or Loop publication authorization.';
