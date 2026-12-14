-- Narrow least-privilege correction for three Bridge tables.
-- Scope: authenticated/anon ACLs only. Preserve owner-scoped/admin CRUD as
-- defined by existing RLS policies. Do not change service_role, postgres,
-- table ownership, RLS policies, or default privileges.
--
-- This migration is intended for isolated validation first. It must not be
-- applied to Production without separate explicit authorization.

-- Buyer prospects: migration/policy model permits authenticated
-- SELECT, INSERT, UPDATE only; DELETE and non-row privileges are unnecessary.
REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
ON TABLE public.bridge_buyer_prospects
FROM authenticated;

-- Production assets: preserve title-owner CRUD; remove only non-row privileges.
REVOKE TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
ON TABLE public.bridge_production_assets
FROM authenticated;

-- Story / Concept: anonymous RLS explicitly denies access; remove direct ACLs.
REVOKE ALL PRIVILEGES
ON TABLE public.bridge_story_concept_submissions
FROM anon;

-- Preserve authenticated owner-scoped CRUD; remove only MAINTAIN.
REVOKE MAINTAIN
ON TABLE public.bridge_story_concept_submissions
FROM authenticated;
