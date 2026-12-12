# Testing-only database migrations

SQL files in this directory are specific to the Crayons Bridge Testing project.

- Do not move these files into `supabase/migrations/`.
- Do not apply them to Production.
- Production migration candidates belong in `supabase/migrations/` and must pass the canonical local replay and review process.
- Testing migration history can contain project-specific reconciliation steps that are not part of the Production ledger.

