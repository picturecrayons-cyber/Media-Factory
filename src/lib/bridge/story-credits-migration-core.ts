/** Pure logic for the Story credits migration applier; see story-credits-migration.ts. */

export const STORY_CREDITS_MIGRATION_ID =
  "20261219110000_bridge_story_concept_paid_creator_credits";

/** Hardcoded statements, identical in effect to the migration file. */
export const STORY_CREDITS_MIGRATION_STATEMENTS: readonly string[] = [
  `create table if not exists public.bridge_story_concept_credits (
     id uuid primary key default gen_random_uuid(),
     user_id text not null,
     payment_id text not null unique references public.bridge_payments(id) on delete restrict,
     status text not null default 'available'
       check (status in ('available', 'consumed', 'refunded')),
     amount_paise integer not null check (amount_paise > 0),
     currency text not null default 'INR' check (currency = 'INR'),
     consumed_title_id text references public.bridge_titles(id) on delete set null,
     consumed_concept_id uuid references public.bridge_story_concept_submissions(id) on delete set null,
     created_at timestamptz not null default now(),
     consumed_at timestamptz,
     updated_at timestamptz not null default now()
   )`,
  `create index if not exists bridge_story_concept_credits_user_status_idx
     on public.bridge_story_concept_credits (user_id, status, created_at)`,
  `create index if not exists bridge_story_concept_credits_consumed_concept_idx
     on public.bridge_story_concept_credits (consumed_concept_id)`,
  `alter table public.bridge_story_concept_credits enable row level security`,
  `revoke all on public.bridge_story_concept_credits from public, anon, authenticated`,
  `grant select, insert, update, delete on public.bridge_story_concept_credits to service_role`,
  `drop policy if exists deny_anon_authenticated_bridge_story_concept_credits
     on public.bridge_story_concept_credits`,
  `create policy deny_anon_authenticated_bridge_story_concept_credits
     on public.bridge_story_concept_credits for all to anon, authenticated
     using (false) with check (false)`,
  `comment on table public.bridge_story_concept_credits is
     'One paid Story/Concept submission credit per captured creator payment. Server-runtime only; no direct client access.'`,
  `alter table public.bridge_story_concept_submissions
     add column if not exists credit_id uuid
       references public.bridge_story_concept_credits(id) on delete set null,
     add column if not exists payment_id text
       references public.bridge_payments(id) on delete set null,
     add column if not exists submission_source text
       check (submission_source is null or submission_source in ('studio', 'creator_paid', 'internal'))`,
];

export interface StoryCreditsMigrationStatus {
  migrationId: string;
  applied: boolean;
  tableExists: boolean;
  linkColumns: number;
  rlsEnabled: boolean;
  denyPolicies: number;
  indexes: number;
}

/** Pure assessment of a verification row; unit-tested without a database. */
export function assessStoryCreditsMigration(row: {
  table_exists: boolean;
  link_columns: number | string;
  rls_enabled: boolean;
  deny_policies: number | string;
  indexes: number | string;
}): StoryCreditsMigrationStatus {
  const status: StoryCreditsMigrationStatus = {
    migrationId: STORY_CREDITS_MIGRATION_ID,
    applied: false,
    tableExists: Boolean(row.table_exists),
    linkColumns: Number(row.link_columns),
    rlsEnabled: Boolean(row.rls_enabled),
    denyPolicies: Number(row.deny_policies),
    indexes: Number(row.indexes),
  };
  status.applied =
    status.tableExists &&
    status.linkColumns === 3 &&
    status.rlsEnabled &&
    status.denyPolicies >= 1 &&
    status.indexes >= 2;
  return status;
}

/** Pure authz rule; unit-tested. Super Admin with verified email only. */
export function canApplyStoryCreditsMigration(actor: {
  internalRole: string | null;
  emailVerified: boolean;
}): boolean {
  return actor.internalRole === "super_admin" && actor.emailVerified;
}

