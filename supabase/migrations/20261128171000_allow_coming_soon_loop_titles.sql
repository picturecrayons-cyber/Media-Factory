alter table public.loop_titles
  drop constraint if exists loop_titles_status_check;

alter table public.loop_titles
  add constraint loop_titles_status_check
  check (status = any (array[
    'DRAFT'::text,
    'APPROVED'::text,
    'PUBLISHED'::text,
    'ARCHIVED'::text,
    'REVOKED'::text,
    'COMING_SOON'::text
  ]));