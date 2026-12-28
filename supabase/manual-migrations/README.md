# Manual-only Supabase migrations

SQL files in this directory are intentionally excluded from `supabase/migrations`.
They are not automatically applied by Supabase CLI or the Supabase GitHub integration.

Each candidate must also be registered in the Bridge Super Admin Database Updates registry
with `autoApply: false`. Apply only after an explicit release decision and a verified
isolated database rehearsal. Production remains HOLD / NOT CERTIFIED until separately
authorized.
