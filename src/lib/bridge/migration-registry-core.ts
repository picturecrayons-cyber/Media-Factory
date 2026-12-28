/**
 * Unified Super Admin migration registry (pure logic; server fns in
 * migration-desk.ts).
 *
 * Every production migration that a feature needs before it can go live is
 * registered here with its hardcoded, idempotent statements — identical in
 * effect to its supabase/migrations/<id>.sql file — plus a verification
 * spec (tables / columns / indexes / deny policies) read back from the
 * database to decide applied vs pending. The client can only send a
 * registered migration id + literal confirm; no arbitrary SQL ever runs.
 *
 * When a new feature PR adds a migration, register it here in the same PR.
 * Registered migrations are applied AUTOMATICALLY by the app on the first
 * database use after a production deploy (migration-auto.ts) — no human
 * Apply click. /admin -> Database updates remains as status + fallback.
 */
import {
  STORY_CREDITS_MIGRATION_ID,
  STORY_CREDITS_MIGRATION_STATEMENTS,
} from "./story-credits-migration-core.ts";

export interface MigrationVerifySpec {
  tables: readonly string[];
  /** [table, column] pairs that must exist. */
  columns: readonly (readonly [string, string])[];
  indexes: readonly string[];
  /**
   * Deny policies as [table, policy] pairs. Policy names are only unique
   * per table in Postgres, so counting names alone could mask a missing
   * policy on the table that matters (post-deploy audit, 2026-12-20).
   */
  policies: readonly (readonly [string, string])[];
  /**
   * Constraints that must exist with a definition containing the given
   * text. Needed when a migration REPLACES a constraint on an existing
   * table: table/columns already exist, so without this the migration
   * would read as applied while the old constraint still blocks writes
   * (the 2026-12-19 licence-schedule sign error).
   */
  constraints?: readonly {
    table: string;
    name: string;
    definitionIncludes: string;
  }[];
}

export interface RegisteredMigration {
  id: string;
  label: string;
  /** What goes live once this is applied. */
  feature: string;
  /**
   * false keeps a registered candidate available to the authenticated
   * manual migration desk while preventing first-request Production
   * auto-application. Omitted means eligible for automatic application.
   */
  autoApply?: boolean;
  statements: readonly string[];
  verify: MigrationVerifySpec;
}

export const MIGRATION_REGISTRY: readonly RegisteredMigration[] = [
  {
    id: "20261229100000_bridge_asset_display_label_events",
    label: "Bridge asset display-label history",
    feature: "Super Admin-only display labels in Title Management Media Vault",
    autoApply: false,
    statements: [
      "create table if not exists public.bridge_asset_display_label_events (id uuid primary key default gen_random_uuid(), event_order bigint generated always as identity unique, asset_id text not null references public.bridge_assets(id) on delete restrict, title_id text not null references public.bridge_titles(id) on delete restrict, previous_label text not null check (char_length(trim(previous_label)) between 1 and 80), display_label text not null check (char_length(trim(display_label)) between 1 and 80), changed_by text not null references public.bridge_profiles(user_id) on delete restrict, created_at timestamptz not null default now())",
      "create index if not exists bridge_asset_display_label_events_asset_idx on public.bridge_asset_display_label_events (asset_id, event_order desc)",
      "create index if not exists bridge_asset_display_label_events_title_idx on public.bridge_asset_display_label_events (title_id, event_order desc)",
      "alter table public.bridge_asset_display_label_events enable row level security",
      "alter table public.bridge_asset_display_label_events force row level security",
      "revoke all on public.bridge_asset_display_label_events from public, anon, authenticated, service_role",
      "grant select, insert on public.bridge_asset_display_label_events to service_role",
      "drop policy if exists deny_browser_bridge_asset_display_label_events on public.bridge_asset_display_label_events",
      "create policy deny_browser_bridge_asset_display_label_events on public.bridge_asset_display_label_events for all to anon, authenticated using (false) with check (false)",
      "comment on table public.bridge_asset_display_label_events is 'Append-only Super Admin display-label history for Bridge title assets. Technical asset kind and stored object are unchanged.'"
    ],
    verify: {
      tables: ["bridge_asset_display_label_events"],
      columns: [
        ["bridge_asset_display_label_events", "id"],
        ["bridge_asset_display_label_events", "event_order"],
        ["bridge_asset_display_label_events", "asset_id"],
        ["bridge_asset_display_label_events", "title_id"],
        ["bridge_asset_display_label_events", "previous_label"],
        ["bridge_asset_display_label_events", "display_label"],
        ["bridge_asset_display_label_events", "changed_by"],
        ["bridge_asset_display_label_events", "created_at"]
      ],
      indexes: [
        "bridge_asset_display_label_events_asset_idx",
        "bridge_asset_display_label_events_title_idx"
      ],
      policies: [
        ["bridge_asset_display_label_events", "deny_browser_bridge_asset_display_label_events"]
      ]
    }
  },
  {
    id: STORY_CREDITS_MIGRATION_ID,
    label: "Story / Concept paid credits",
    feature: "Creator Pay \u20b9999 story submission credits",
    statements: STORY_CREDITS_MIGRATION_STATEMENTS,
    verify: {
      tables: ["bridge_story_concept_credits"],
      columns: [
        ["bridge_story_concept_credits", "id"],
        ["bridge_story_concept_credits", "user_id"],
        ["bridge_story_concept_credits", "payment_id"],
        ["bridge_story_concept_credits", "status"],
        ["bridge_story_concept_credits", "amount_paise"],
        ["bridge_story_concept_submissions", "credit_id"],
        ["bridge_story_concept_submissions", "payment_id"],
        ["bridge_story_concept_submissions", "submission_source"],
      ],
      indexes: [
        "bridge_story_concept_credits_user_status_idx",
        "bridge_story_concept_credits_consumed_concept_idx",
      ],
      policies: [
        ["bridge_story_concept_credits", "deny_anon_authenticated_bridge_story_concept_credits"],
      ],
    },
  },
  {
    id: "20261219113000_bridge_organization_billing_profile",
    label: "Organisation / GST / payout profile",
    feature: "Account organisation section + Super Admin verification queue",
    statements: [
  "create table if not exists public.bridge_organization_profiles (\n  user_id text primary key references public.bridge_profiles(user_id) on delete cascade,\n  organization_id uuid references public.bridge_organizations(id) on delete set null,\n  banner_name text,\n  entity_type text check (entity_type is null or entity_type in (\n    'individual','proprietorship','partnership','llp','private_limited',\n    'public_limited','trust','society','other'\n  )),\n  legal_name text,\n  signatory_name text,\n  signatory_role text,\n  registered_address text,\n  state text,\n  pin_code text check (pin_code is null or pin_code ~ '^[1-9][0-9]{5}$'),\n  phone text,\n  billing_email text,\n  gst_registered boolean not null default false,\n  gstin text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),\n  pan text check (pan is null or pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),\n  registration_number text,\n  payout_account_holder text,\n  payout_account_number text check (payout_account_number is null or payout_account_number ~ '^[0-9]{6,20}$'),\n  payout_ifsc text check (payout_ifsc is null or payout_ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),\n  payout_bank_name text,\n  payout_branch text,\n  payout_upi text,\n  payout_updated_at timestamptz,\n  payout_updated_by text references public.bridge_profiles(user_id) on delete set null,\n  verification_status text not null default 'not_submitted'\n    check (verification_status in ('not_submitted','pending','verified','rejected')),\n  verified_by text references public.bridge_profiles(user_id) on delete set null,\n  verified_at timestamptz,\n  created_at timestamptz not null default now(),\n  updated_at timestamptz not null default now(),\n  constraint bridge_organization_profiles_gstin_when_registered\n    check (not gst_registered or gstin is not null)\n)",
  "create index if not exists bridge_organization_profiles_verification_idx\n  on public.bridge_organization_profiles (verification_status, updated_at desc)",
  "create index if not exists bridge_organization_profiles_organization_idx\n  on public.bridge_organization_profiles (organization_id)\n  where organization_id is not null",
  "create table if not exists public.bridge_organization_documents (\n  id text primary key,\n  user_id text not null references public.bridge_profiles(user_id) on delete cascade,\n  document_type text not null check (document_type in (\n    'GST_CERTIFICATE','PAN_CARD','INCORPORATION_OR_REGISTRATION',\n    'SIGNATORY_ID','CANCELLED_CHEQUE','OTHER'\n  )),\n  file_name text not null,\n  content_type text not null check (content_type in (\n    'application/pdf','image/jpeg','image/png','image/webp'\n  )),\n  byte_size bigint check (byte_size is null or (byte_size > 0 and byte_size <= 10485760)),\n  storage_key text not null unique,\n  status text not null default 'PENDING_UPLOAD'\n    check (status in ('PENDING_UPLOAD','PENDING_REVIEW','VERIFIED','REJECTED')),\n  review_note text,\n  reviewed_by text references public.bridge_profiles(user_id) on delete set null,\n  reviewed_at timestamptz,\n  created_at timestamptz not null default now(),\n  updated_at timestamptz not null default now()\n)",
  "create index if not exists bridge_organization_documents_user_idx\n  on public.bridge_organization_documents (user_id, created_at desc)",
  "create index if not exists bridge_organization_documents_queue_idx\n  on public.bridge_organization_documents (status, created_at)\n  where status = 'PENDING_REVIEW'",
  "alter table public.bridge_organization_profiles enable row level security",
  "alter table public.bridge_organization_documents enable row level security",
  "revoke all on public.bridge_organization_profiles from public, anon, authenticated",
  "revoke all on public.bridge_organization_documents from public, anon, authenticated",
  "grant select, insert, update, delete on public.bridge_organization_profiles to service_role",
  "grant select, insert, update, delete on public.bridge_organization_documents to service_role",
  "drop policy if exists deny_anon_authenticated_bridge_organization_profiles\n  on public.bridge_organization_profiles",
  "create policy deny_anon_authenticated_bridge_organization_profiles\n  on public.bridge_organization_profiles for all to anon, authenticated\n  using (false) with check (false)",
  "drop policy if exists deny_anon_authenticated_bridge_organization_documents\n  on public.bridge_organization_documents",
  "create policy deny_anon_authenticated_bridge_organization_documents\n  on public.bridge_organization_documents for all to anon, authenticated\n  using (false) with check (false)",
  "comment on table public.bridge_organization_profiles is\n  'Legal/billing/payout identity of the organisation behind a Bridge account. Server-runtime only; PAN/bank masked in all responses and audit records.'",
  "comment on table public.bridge_organization_documents is\n  'Private KYC documents (GST/PAN/registration/signatory ID/bank proof) verified by Super Admin. Server-runtime only; signed download for owner and Super Admin only.'"
],
    verify: {
      tables: [
  "bridge_organization_profiles",
  "bridge_organization_documents"
],
      columns: [
        ["bridge_organization_profiles", "user_id"],
        ["bridge_organization_profiles", "legal_name"],
        ["bridge_organization_profiles", "gstin"],
        ["bridge_organization_profiles", "pan"],
        ["bridge_organization_profiles", "verification_status"],
        ["bridge_organization_documents", "id"],
        ["bridge_organization_documents", "user_id"],
        ["bridge_organization_documents", "document_type"],
        ["bridge_organization_documents", "storage_key"],
        ["bridge_organization_documents", "status"],
      ],
      indexes: [
  "bridge_organization_profiles_verification_idx",
  "bridge_organization_profiles_organization_idx",
  "bridge_organization_documents_user_idx",
  "bridge_organization_documents_queue_idx"
],
      policies: [
        ["bridge_organization_profiles", "deny_anon_authenticated_bridge_organization_profiles"],
        ["bridge_organization_documents", "deny_anon_authenticated_bridge_organization_documents"],
      ],
    },
  },
  {
    id: "20261219120000_bridge_title_archive",
    label: "Title archive (test-title cleanup)",
    feature: "Library cleanup archive/restore buttons",
    statements: [
  "alter table public.bridge_titles add column if not exists archived_at timestamptz",
  "alter table public.bridge_titles add column if not exists archived_by text",
  "create index if not exists bridge_titles_archived_at_idx on public.bridge_titles (archived_at) where archived_at is not null"
],
    verify: {
      tables: [],
      columns: [
  [
    "bridge_titles",
    "archived_at"
  ],
  [
    "bridge_titles",
    "archived_by"
  ]
],
      indexes: [
  "bridge_titles_archived_at_idx"
],
      policies: [],
    },
  },
  {
    id: "20261219120000_bridge_agreement_drafts",
    label: "Agreement drafts + owner signature",
    feature: "Prepare agreement draft / owner Accept & sign",
    statements: [
  "create table if not exists public.bridge_agreement_drafts (\n  id uuid primary key default gen_random_uuid(),\n  title_id text not null references public.bridge_titles(id) on delete restrict,\n  owner_user_id text not null references public.bridge_profiles(user_id) on delete restrict,\n  status text not null default 'DRAFT'\n    check (status in ('DRAFT','SENT','CHANGES_REQUESTED','SIGNED','SUPERSEDED')),\n  agreement_version text not null,\n  terms jsonb not null,\n  agreement_text text not null,\n  agreement_text_sha256 text not null,\n  created_by text not null references public.bridge_profiles(user_id) on delete restrict,\n  sent_at timestamptz,\n  change_note text,\n  signed_name text,\n  signed_at timestamptz,\n  signed_ip text,\n  document_id text,\n  rights_grant_id uuid,\n  license_id uuid,\n  created_at timestamptz not null default now(),\n  updated_at timestamptz not null default now(),\n  constraint bridge_agreement_drafts_signed_check\n    check (status <> 'SIGNED' or (signed_name is not null and signed_at is not null))\n)",
  "create index if not exists bridge_agreement_drafts_title_idx\n  on public.bridge_agreement_drafts(title_id, created_at desc)",
  "create index if not exists bridge_agreement_drafts_owner_idx\n  on public.bridge_agreement_drafts(owner_user_id, status)",
  "alter table public.bridge_agreement_drafts enable row level security",
  "revoke all on public.bridge_agreement_drafts from public, anon, authenticated",
  "grant select, insert, update on public.bridge_agreement_drafts to service_role",
  "drop policy if exists bridge_agreement_drafts_deny_browser on public.bridge_agreement_drafts",
  "create policy bridge_agreement_drafts_deny_browser\n  on public.bridge_agreement_drafts for all to anon, authenticated\n  using (false) with check (false)"
],
    verify: {
      tables: [
  "bridge_agreement_drafts"
],
      columns: [
        ["bridge_agreement_drafts", "id"],
        ["bridge_agreement_drafts", "title_id"],
        ["bridge_agreement_drafts", "owner_user_id"],
        ["bridge_agreement_drafts", "status"],
        ["bridge_agreement_drafts", "agreement_text_sha256"],
        ["bridge_agreement_drafts", "signed_at"],
      ],
      indexes: [
  "bridge_agreement_drafts_title_idx",
  "bridge_agreement_drafts_owner_idx"
],
      policies: [
        ["bridge_agreement_drafts", "bridge_agreement_drafts_deny_browser"],
      ],
    },
  },
  {
    id: "20261219130000_bridge_channel_listings",
    label: "Submission channels (Buyers/Investors private)",
    feature: "Channel listings, access approvals, enquiries",
    statements: [
  "create table if not exists public.bridge_channel_listings (\n  id uuid primary key default gen_random_uuid(),\n  title_id text not null references public.bridge_titles(id) on delete cascade,\n  channel text not null check (channel in ('buyer', 'investor')),\n  status text not null default 'unlisted' check (status in ('listed', 'unlisted')),\n  headline text,\n  terms_note text,\n  ask_amount_paise bigint check (ask_amount_paise is null or ask_amount_paise >= 0),\n  listed_by text,\n  listed_at timestamptz,\n  unlisted_at timestamptz,\n  created_at timestamptz not null default now(),\n  updated_at timestamptz not null default now(),\n  unique (title_id, channel)\n)",
  "create table if not exists public.bridge_channel_access (\n  user_id text not null,\n  channel text not null check (channel in ('buyer', 'investor')),\n  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),\n  note text,\n  requested_at timestamptz not null default now(),\n  decided_by text,\n  decided_at timestamptz,\n  updated_at timestamptz not null default now(),\n  primary key (user_id, channel)\n)",
  "create table if not exists public.bridge_channel_enquiries (\n  id uuid primary key default gen_random_uuid(),\n  title_id text not null references public.bridge_titles(id) on delete cascade,\n  channel text not null check (channel in ('buyer', 'investor')),\n  enquirer_user_id text not null,\n  message text not null check (char_length(message) between 1 and 2000),\n  status text not null default 'new' check (status in ('new', 'acknowledged', 'closed')),\n  created_at timestamptz not null default now(),\n  updated_at timestamptz not null default now()\n)",
  "create index if not exists bridge_channel_listings_channel_status_idx\n  on public.bridge_channel_listings (channel, status, updated_at desc)",
  "create index if not exists bridge_channel_access_status_idx\n  on public.bridge_channel_access (channel, status, requested_at desc)",
  "create index if not exists bridge_channel_enquiries_title_idx\n  on public.bridge_channel_enquiries (title_id, channel, created_at desc)",
  "create index if not exists bridge_channel_enquiries_status_idx\n  on public.bridge_channel_enquiries (status, created_at desc)",
  "alter table public.bridge_channel_listings enable row level security",
  "alter table public.bridge_channel_access enable row level security",
  "alter table public.bridge_channel_enquiries enable row level security",
  "revoke all on public.bridge_channel_listings from public, anon, authenticated",
  "revoke all on public.bridge_channel_access from public, anon, authenticated",
  "revoke all on public.bridge_channel_enquiries from public, anon, authenticated",
  "grant select, insert, update, delete on public.bridge_channel_listings to service_role",
  "grant select, insert, update, delete on public.bridge_channel_access to service_role",
  "grant select, insert, update, delete on public.bridge_channel_enquiries to service_role",
  "drop policy if exists deny_anon_authenticated_bridge_channel_listings on public.bridge_channel_listings",
  "create policy deny_anon_authenticated_bridge_channel_listings\n  on public.bridge_channel_listings for all to anon, authenticated\n  using (false) with check (false)",
  "drop policy if exists deny_anon_authenticated_bridge_channel_access on public.bridge_channel_access",
  "create policy deny_anon_authenticated_bridge_channel_access\n  on public.bridge_channel_access for all to anon, authenticated\n  using (false) with check (false)",
  "drop policy if exists deny_anon_authenticated_bridge_channel_enquiries on public.bridge_channel_enquiries",
  "create policy deny_anon_authenticated_bridge_channel_enquiries\n  on public.bridge_channel_enquiries for all to anon, authenticated\n  using (false) with check (false)",
  "comment on table public.bridge_channel_listings is\n  'Super Admin private listings of a title to approved buyers or investors. Loop (public) publication is separate and keeps its existing gates.'",
  "comment on table public.bridge_channel_access is\n  'Super Admin approval for a buyer/investor account to see private channel listings.'",
  "comment on table public.bridge_channel_enquiries is\n  'Buyer/investor enquiries on private listings; notifies Super Admin and the title owner.'"
],
    verify: {
      tables: [
  "bridge_channel_listings",
  "bridge_channel_access",
  "bridge_channel_enquiries"
],
      columns: [
        ["bridge_channel_listings", "id"],
        ["bridge_channel_listings", "title_id"],
        ["bridge_channel_listings", "channel"],
        ["bridge_channel_listings", "status"],
        ["bridge_channel_access", "user_id"],
        ["bridge_channel_access", "channel"],
        ["bridge_channel_access", "status"],
        ["bridge_channel_enquiries", "id"],
        ["bridge_channel_enquiries", "title_id"],
        ["bridge_channel_enquiries", "enquirer_user_id"],
        ["bridge_channel_enquiries", "status"],
      ],
      indexes: [
  "bridge_channel_listings_channel_status_idx",
  "bridge_channel_access_status_idx",
  "bridge_channel_enquiries_title_idx",
  "bridge_channel_enquiries_status_idx"
],
      policies: [
        ["bridge_channel_listings", "deny_anon_authenticated_bridge_channel_listings"],
        ["bridge_channel_access", "deny_anon_authenticated_bridge_channel_access"],
        ["bridge_channel_enquiries", "deny_anon_authenticated_bridge_channel_enquiries"],
      ],
    },
  },
  {
    id: "20261219140000_bridge_invites_mapping",
    label: "Invitations + buyer/investor mapping + Loop viewer invites",
    feature: "Invitations & Mapping desk",
    statements: [
  "create table if not exists public.bridge_role_invites (\n  id text primary key,\n  email text not null,\n  display_name text,\n  invite_role text not null check (invite_role in ('creator','studio','buyer','investor','cinema_owner')),\n  title_ids text[] not null default '{}',\n  token_hash text not null unique,\n  invited_by text not null,\n  expires_at timestamptz not null,\n  accepted_at timestamptz,\n  accepted_user_id text,\n  revoked_at timestamptz,\n  email_sent_at timestamptz,\n  email_error text,\n  created_at timestamptz not null default now(),\n  updated_at timestamptz not null default now()\n)",
  "create table if not exists public.bridge_title_audience_maps (\n  id uuid primary key default gen_random_uuid(),\n  title_id text not null references public.bridge_titles(id) on delete cascade,\n  channel text not null check (channel in ('buyer','investor','owner')),\n  audience_scope text not null default 'account' check (audience_scope in ('account','all_approved')),\n  user_id text,\n  status text not null default 'active' check (status in ('active','unmapped')),\n  mapped_by text,\n  created_at timestamptz not null default now(),\n  updated_at timestamptz not null default now(),\n  check ((audience_scope = 'account' and user_id is not null)\n      or (audience_scope = 'all_approved' and user_id is null))\n)",
  "create unique index if not exists bridge_title_audience_maps_account_uq\n  on public.bridge_title_audience_maps (title_id, channel, user_id)\n  where audience_scope = 'account'",
  "create unique index if not exists bridge_title_audience_maps_all_uq\n  on public.bridge_title_audience_maps (title_id, channel)\n  where audience_scope = 'all_approved'",
  "create table if not exists public.bridge_loop_viewer_invites (\n  id text primary key,\n  email text not null,\n  display_name text,\n  title_id text references public.bridge_titles(id) on delete set null,\n  access_kind text not null default 'rent' check (access_kind in ('rent','comp_preview')),\n  comp_hours integer check (comp_hours is null or comp_hours between 1 and 168),\n  token_hash text not null unique,\n  invited_by text not null,\n  expires_at timestamptz not null,\n  accepted_at timestamptz,\n  revoked_at timestamptz,\n  email_sent_at timestamptz,\n  email_error text,\n  created_at timestamptz not null default now(),\n  updated_at timestamptz not null default now(),\n  check (access_kind = 'rent' or comp_hours is not null)\n)",
  "create index if not exists bridge_role_invites_email_idx\n  on public.bridge_role_invites (lower(email), created_at desc)",
  "create index if not exists bridge_role_invites_status_idx\n  on public.bridge_role_invites (accepted_at, revoked_at, expires_at)",
  "create index if not exists bridge_title_audience_maps_title_idx\n  on public.bridge_title_audience_maps (title_id, channel, status)",
  "create index if not exists bridge_title_audience_maps_user_idx\n  on public.bridge_title_audience_maps (user_id, channel, status)",
  "create index if not exists bridge_loop_viewer_invites_email_idx\n  on public.bridge_loop_viewer_invites (lower(email), created_at desc)",
  "alter table public.bridge_role_invites enable row level security",
  "alter table public.bridge_title_audience_maps enable row level security",
  "alter table public.bridge_loop_viewer_invites enable row level security",
  "revoke all on public.bridge_role_invites from public, anon, authenticated",
  "revoke all on public.bridge_title_audience_maps from public, anon, authenticated",
  "revoke all on public.bridge_loop_viewer_invites from public, anon, authenticated",
  "grant select, insert, update, delete on public.bridge_role_invites to service_role",
  "grant select, insert, update, delete on public.bridge_title_audience_maps to service_role",
  "grant select, insert, update, delete on public.bridge_loop_viewer_invites to service_role",
  "drop policy if exists deny_anon_authenticated_bridge_role_invites on public.bridge_role_invites",
  "create policy deny_anon_authenticated_bridge_role_invites\n  on public.bridge_role_invites for all to anon, authenticated\n  using (false) with check (false)",
  "drop policy if exists deny_anon_authenticated_bridge_title_audience_maps on public.bridge_title_audience_maps",
  "create policy deny_anon_authenticated_bridge_title_audience_maps\n  on public.bridge_title_audience_maps for all to anon, authenticated\n  using (false) with check (false)",
  "drop policy if exists deny_anon_authenticated_bridge_loop_viewer_invites on public.bridge_loop_viewer_invites",
  "create policy deny_anon_authenticated_bridge_loop_viewer_invites\n  on public.bridge_loop_viewer_invites for all to anon, authenticated\n  using (false) with check (false)",
  "comment on table public.bridge_role_invites is\n  'Super Admin email invitations for creator/studio/buyer/investor/cinema-owner accounts, optional title mapping applied on accept.'",
  "comment on table public.bridge_title_audience_maps is\n  'Super Admin mapping of a title to specific buyer/investor/owner accounts or all approved accounts of a channel. Private; honest rights badge derived live.'",
  "comment on table public.bridge_loop_viewer_invites is\n  'Super Admin invitations for real viewers to Crayons Loop. Rent by default; comp_preview only by explicit Super Admin choice with audit.'"
],
    verify: {
      tables: [
  "bridge_role_invites",
  "bridge_title_audience_maps",
  "bridge_loop_viewer_invites"
],
      columns: [
        ["bridge_role_invites", "id"],
        ["bridge_role_invites", "email"],
        ["bridge_role_invites", "invite_role"],
        ["bridge_role_invites", "token_hash"],
        ["bridge_role_invites", "expires_at"],
        ["bridge_title_audience_maps", "id"],
        ["bridge_title_audience_maps", "title_id"],
        ["bridge_title_audience_maps", "channel"],
        ["bridge_title_audience_maps", "audience_scope"],
        ["bridge_title_audience_maps", "user_id"],
        ["bridge_title_audience_maps", "status"],
        ["bridge_loop_viewer_invites", "id"],
        ["bridge_loop_viewer_invites", "email"],
        ["bridge_loop_viewer_invites", "token_hash"],
        ["bridge_loop_viewer_invites", "access_kind"],
      ],
      indexes: [
  "bridge_title_audience_maps_account_uq",
  "bridge_title_audience_maps_all_uq",
  "bridge_role_invites_email_idx",
  "bridge_role_invites_status_idx",
  "bridge_title_audience_maps_title_idx",
  "bridge_title_audience_maps_user_idx",
  "bridge_loop_viewer_invites_email_idx"
],
      policies: [
        ["bridge_role_invites", "deny_anon_authenticated_bridge_role_invites"],
        ["bridge_title_audience_maps", "deny_anon_authenticated_bridge_title_audience_maps"],
        ["bridge_loop_viewer_invites", "deny_anon_authenticated_bridge_loop_viewer_invites"],
      ],
    },
  },
  {
    "id": "20261219150000_bridge_story_concept_buyer_mapping",
    "label": "Story review to Buyer mapping",
    "feature": "Super Admin map shortlisted concepts to buyers; buyer Express interest",
    "statements": [
      "create table if not exists public.bridge_story_concept_submissions (\n  id uuid primary key default gen_random_uuid(),\n  title_id text not null unique references public.bridge_titles(id) on delete cascade,\n  logline text, synopsis text, treatment_url text, screenplay_url text,\n  genre text[] default '{}', estimated_budget_range text,\n  target_platforms text[] default '{}',\n  curation_status text not null default 'PENDING'\n    check (curation_status in ('PENDING','UNDER_REVIEW','APPROVED','REJECTED','INTRODUCED_TO_BUYERS')),\n  admin_notes text, introduced_to_buyers_at timestamptz,\n  created_at timestamptz not null default now(),\n  updated_at timestamptz not null default now()\n)",
      "alter table public.bridge_story_concept_submissions\n  add column if not exists review_note text,\n  add column if not exists info_requested_at timestamptz,\n  add column if not exists creator_name_consent boolean not null default false",
      "create table if not exists public.bridge_story_concept_buyer_mappings (\n  id uuid primary key default gen_random_uuid(),\n  concept_id uuid not null references public.bridge_story_concept_submissions(id) on delete cascade,\n  buyer_user_id text not null,\n  format_tags text[] not null default '{}',\n  status text not null default 'active' check (status in ('active','revoked')),\n  mapped_by text not null,\n  created_at timestamptz not null default now(),\n  revoked_at timestamptz,\n  unique (concept_id, buyer_user_id)\n)",
      "create table if not exists public.bridge_story_concept_buyer_views (\n  id uuid primary key default gen_random_uuid(),\n  concept_id uuid not null references public.bridge_story_concept_submissions(id) on delete cascade,\n  buyer_user_id text not null,\n  viewed_at timestamptz not null default now()\n)",
      "create index if not exists bridge_story_mapping_buyer_idx\n  on public.bridge_story_concept_buyer_mappings (buyer_user_id, status, created_at desc)",
      "create index if not exists bridge_story_views_concept_idx\n  on public.bridge_story_concept_buyer_views (concept_id, viewed_at desc)",
      "create table if not exists public.bridge_buyer_interest (\n  id uuid primary key default gen_random_uuid(),\n  concept_submission_id uuid not null references public.bridge_story_concept_submissions(id) on delete cascade,\n  buyer_user_id text not null,\n  interest_level text not null default 'VIEWED'\n    check (interest_level in ('VIEWED','INTERESTED','REQUESTED_MATERIALS','PASSED')),\n  notes text,\n  created_at timestamptz not null default now()\n)",
      "create unique index if not exists bridge_buyer_interest_unique_idx\n  on public.bridge_buyer_interest (concept_submission_id, buyer_user_id)",
      "alter table public.bridge_story_concept_submissions enable row level security",
      "alter table public.bridge_buyer_interest enable row level security",
      "alter table public.bridge_story_concept_buyer_mappings enable row level security",
      "alter table public.bridge_story_concept_buyer_views enable row level security",
      "revoke all on public.bridge_story_concept_buyer_mappings from public, anon, authenticated",
      "revoke all on public.bridge_story_concept_buyer_views from public, anon, authenticated",
      "grant select, insert, update, delete on public.bridge_story_concept_buyer_mappings to service_role",
      "grant select, insert, update, delete on public.bridge_story_concept_buyer_views to service_role",
      "drop policy if exists deny_anon_authenticated_story_mappings on public.bridge_story_concept_buyer_mappings",
      "create policy deny_anon_authenticated_story_mappings on public.bridge_story_concept_buyer_mappings\n  for all to anon, authenticated using (false) with check (false)",
      "drop policy if exists deny_anon_authenticated_story_views on public.bridge_story_concept_buyer_views",
      "create policy deny_anon_authenticated_story_views on public.bridge_story_concept_buyer_views\n  for all to anon, authenticated using (false) with check (false)",
      "revoke all on public.bridge_story_concept_submissions from public, anon, authenticated",
      "revoke all on public.bridge_buyer_interest from public, anon, authenticated",
      "grant select, insert, update, delete on public.bridge_story_concept_submissions to service_role",
      "grant select, insert, update, delete on public.bridge_buyer_interest to service_role"
    ],
    "verify": {
      "tables": [
        "bridge_story_concept_submissions",
        "bridge_story_concept_buyer_mappings",
        "bridge_story_concept_buyer_views",
        "bridge_buyer_interest"
      ],
      "columns": [
        ["bridge_story_concept_submissions", "review_note"],
        ["bridge_story_concept_submissions", "info_requested_at"],
        ["bridge_story_concept_submissions", "creator_name_consent"],
        ["bridge_story_concept_buyer_mappings", "id"],
        ["bridge_story_concept_buyer_mappings", "concept_id"],
        ["bridge_story_concept_buyer_mappings", "buyer_user_id"],
        ["bridge_story_concept_buyer_mappings", "status"],
        ["bridge_story_concept_buyer_views", "id"],
        ["bridge_story_concept_buyer_views", "concept_id"],
        ["bridge_story_concept_buyer_views", "buyer_user_id"],
        ["bridge_buyer_interest", "id"],
        ["bridge_buyer_interest", "concept_submission_id"],
        ["bridge_buyer_interest", "buyer_user_id"],
        ["bridge_buyer_interest", "interest_level"]
      ],
      "indexes": [
        "bridge_story_mapping_buyer_idx",
        "bridge_story_views_concept_idx",
        "bridge_buyer_interest_unique_idx"
      ],
      "policies": [
        ["bridge_story_concept_buyer_mappings", "deny_anon_authenticated_story_mappings"],
        ["bridge_story_concept_buyer_views", "deny_anon_authenticated_story_views"]
      ]
    }
  },
  {
    id: "20261219160000_bridge_paid_plans",
    autoApply: false,
    label: "Paid plan marking",
    feature: "Super Admin mark offline-paid users (amount + GST) with PAID badge",
    statements: [
      "create table if not exists public.bridge_paid_plans (\n  user_id text primary key references public.bridge_profiles(user_id) on delete cascade,\n  plan_name text not null default 'Bridge paid plan',\n  amount_paise bigint not null check (amount_paise >= 0),\n  gst_paise bigint not null default 0 check (gst_paise >= 0),\n  paid_on date not null default current_date,\n  note text,\n  marked_by text not null,\n  created_at timestamptz not null default now(),\n  updated_at timestamptz not null default now()\n)",
      "create index if not exists bridge_paid_plans_paid_on_idx on public.bridge_paid_plans (paid_on desc)",
      "alter table public.bridge_paid_plans enable row level security",
      "revoke all on public.bridge_paid_plans from public, anon, authenticated",
      "grant select, insert, update, delete on public.bridge_paid_plans to service_role",
      "drop policy if exists deny_anon_authenticated_bridge_paid_plans on public.bridge_paid_plans",
      "create policy deny_anon_authenticated_bridge_paid_plans\n  on public.bridge_paid_plans for all to anon, authenticated\n  using (false) with check (false)",
      "comment on table public.bridge_paid_plans is\n  'Founder-recorded offline paid plan per user (amount + GST + date). Not a payment-gateway record.'"
],
    verify: {
      tables: ["bridge_paid_plans"],
      columns: [
        ["bridge_paid_plans", "user_id"],
        ["bridge_paid_plans", "plan_name"],
        ["bridge_paid_plans", "amount_paise"],
        ["bridge_paid_plans", "gst_paise"],
        ["bridge_paid_plans", "paid_on"],
        ["bridge_paid_plans", "marked_by"],
      ],
      indexes: ["bridge_paid_plans_paid_on_idx"],
      policies: [
        ["bridge_paid_plans", "deny_anon_authenticated_bridge_paid_plans"],
      ],
    },
  },
  {
    id: "20261219180000_bridge_licence_schedule_fix",
    autoApply: false,
    label: "Licence schedule fix",
    feature: "Send licence proposals to owners (bulk Do next) without schedule error",
    statements: [
      "alter table public.bridge_title_licenses add column if not exists requested_rights_model text, add column if not exists approved_rights_model text, add column if not exists requested_term_type text, add column if not exists approved_term_type text, add column if not exists agreement_document_id text, add column if not exists rights_owner_share_percent numeric, add column if not exists distributor_share_percent numeric, add column if not exists requested_third_party_distribution_policy text, add column if not exists approved_third_party_distribution_policy text",
      "alter table public.bridge_title_licenses drop constraint if exists bridge_title_licenses_require_agreement_schedule",
      "alter table public.bridge_title_licenses add constraint bridge_title_licenses_require_agreement_schedule check (status <> 'PENDING_OWNER_ACCEPTANCE' or (requested_rights_model is not null and requested_term_type is not null and requested_third_party_distribution_policy is not null and rights_owner_share_percent is not null and distributor_share_percent is not null and term_years > 0 and effective_at is not null and expires_at > effective_at)) not valid",
      "create index if not exists bridge_title_licenses_schedule_idx on public.bridge_title_licenses (title_id, status)"
],
    verify: {
      tables: ["bridge_title_licenses"],
      columns: [
        ["bridge_title_licenses", "requested_rights_model"],
        ["bridge_title_licenses", "approved_rights_model"],
        ["bridge_title_licenses", "requested_term_type"],
        ["bridge_title_licenses", "approved_term_type"],
        ["bridge_title_licenses", "agreement_document_id"],
        ["bridge_title_licenses", "rights_owner_share_percent"],
        ["bridge_title_licenses", "distributor_share_percent"],
        ["bridge_title_licenses", "requested_third_party_distribution_policy"],
        ["bridge_title_licenses", "approved_third_party_distribution_policy"],
      ],
      indexes: ["bridge_title_licenses_schedule_idx"],
      policies: [],
      constraints: [
        {
          table: "bridge_title_licenses",
          name: "bridge_title_licenses_require_agreement_schedule",
          definitionIncludes: "PENDING_OWNER_ACCEPTANCE",
        },
      ],
    },
  },
  {
    id: "20261219190000_bridge_asset_duplicate_archive",
    label: "Duplicate master archive",
    feature: "Archive exact duplicate masters reversibly (same size + checksum), kept master untouched",
    statements: [
      "alter table public.bridge_assets add column if not exists archived_at timestamptz, add column if not exists archived_by text, add column if not exists archive_reason text, add column if not exists duplicate_of_asset_id text",
      "create index if not exists bridge_assets_archived_idx on public.bridge_assets (archived_at) where archived_at is not null",
      "comment on column public.bridge_assets.archived_at is 'Set when an exact duplicate master is archived (reversible). Storage object retained until a separate purge decision.'",
      "comment on column public.bridge_assets.duplicate_of_asset_id is 'Kept master asset this archived duplicate was verified identical to (same byte size + storage checksum/ETag).'"
    ],
    verify: {
      tables: ["bridge_assets"],
      columns: [
        ["bridge_assets", "archived_at"],
        ["bridge_assets", "archived_by"],
        ["bridge_assets", "archive_reason"],
        ["bridge_assets", "duplicate_of_asset_id"],
      ],
      indexes: ["bridge_assets_archived_idx"],
      policies: [],
    },
  },
  {
    id: "20261220100000_bridge_streaming_copy_kind",
    autoApply: false,
    label: "Streaming copy asset kind",
    feature: "Upload a smaller streaming copy per film; Loop playback prefers it over the heavy master (0-cost smooth streaming)",
    statements: [
      "alter table public.bridge_assets drop constraint if exists bridge_assets_kind_chk",
      "alter table public.bridge_assets add constraint bridge_assets_kind_chk check (kind = any (array['poster'::text,'poster_vertical'::text,'poster_horizontal'::text,'backdrop_horizontal'::text,'thumbnail'::text,'screener'::text,'trailer'::text,'master'::text,'streaming_copy'::text,'subtitle'::text,'technical'::text,'censor_certificate'::text])) not valid",
    ],
    verify: {
      tables: ["bridge_assets"],
      columns: [],
      indexes: [],
      policies: [],
      constraints: [
        {
          table: "bridge_assets",
          name: "bridge_assets_kind_chk",
          definitionIncludes: "streaming_copy",
        },
      ],
    },
  },
  {
    id: "20261220160000_bridge_paid_plan_reference",
    autoApply: false,
    label: "Offline payment reference",
    feature: "Offline paid-plan records carry a unique payment reference + source (never a fake Razorpay record)",
    statements: [
      "alter table public.bridge_paid_plans add column if not exists payment_reference text, add column if not exists payment_source text not null default 'offline'",
      "create unique index if not exists bridge_paid_plans_payment_reference_uidx on public.bridge_paid_plans (payment_reference) where payment_reference is not null",
      "comment on column public.bridge_paid_plans.payment_reference is 'Bank/UPI/receipt reference checked by Super Admin for offline payment; unique when present.'",
      "comment on column public.bridge_paid_plans.payment_source is 'offline = founder-recorded; never a payment-gateway record.'"
    ],
    verify: {
      tables: ["bridge_paid_plans"],
      columns: [["bridge_paid_plans", "payment_reference"], ["bridge_paid_plans", "payment_source"]],
      indexes: ["bridge_paid_plans_payment_reference_uidx"],
      policies: [],
    },
  },
];

export const MIGRATION_IDS = MIGRATION_REGISTRY.map((m) => m.id);

export function findMigration(id: string): RegisteredMigration | null {
  return MIGRATION_REGISTRY.find((m) => m.id === id) ?? null;
}

export interface MigrationStatus {
  id: string;
  label: string;
  feature: string;
  applied: boolean;
  checks: { tables: number; columns: number; indexes: number; policies: number; rls: number; constraints: number };
  expected: { tables: number; columns: number; indexes: number; policies: number; rls: number; constraints: number };
}

/** Pure assessment of verification counts; unit-tested without a database. */
export function assessMigration(
  migration: RegisteredMigration,
  counts: {
    tables: number;
    columns: number;
    indexes: number;
    policies: number;
    rls: number;
    constraints?: number;
  },
): MigrationStatus {
  const expected = {
    tables: migration.verify.tables.length,
    columns: migration.verify.columns.length,
    indexes: migration.verify.indexes.length,
    policies: migration.verify.policies.length,
    // Tables guarded by deny policies must also have RLS actually enabled;
    // policies existing with RLS disabled must not read as applied.
    rls: migration.verify.policies.length > 0 ? migration.verify.tables.length : 0,
    constraints: migration.verify.constraints?.length ?? 0,
  };
  const checks = { ...counts, constraints: counts.constraints ?? 0 };
  return {
    id: migration.id,
    label: migration.label,
    feature: migration.feature,
    applied:
      counts.tables >= expected.tables &&
      counts.columns >= expected.columns &&
      counts.indexes >= expected.indexes &&
      counts.policies >= expected.policies &&
      counts.rls >= expected.rls &&
      checks.constraints >= expected.constraints,
    checks,
    expected,
  };
}

/** Pure authz rule; unit-tested. Verified Super Admin only. */
export function canApplyMigrations(actor: {
  internalRole: string | null;
  emailVerified: boolean;
}): boolean {
  return actor.internalRole === "super_admin" && actor.emailVerified;
}

/**
 * Statement safety guard (unit-tested): registered statements must be
 * idempotent DDL only — no data writes, no drops of tables/columns, no
 * transaction control. Policy drops are allowed only as drop-if-exists
 * immediately recreated by the same migration.
 */
export function isSafeMigrationStatement(statement: string): boolean {
  const s = statement.trim().toLowerCase();
  if (/^(insert|update|delete|truncate|copy|vacuum|begin|commit|rollback)\b/.test(s)) return false;
  if (/^drop\s+(table|column|index|schema|database)\b/.test(s)) return false;
  if (/\bdrop\s+column\b/.test(s)) return false;
  if (/^drop\s+policy\s+if\s+exists\b/.test(s)) return true;
  return /^(create table if not exists|create (unique )?index if not exists|alter table|revoke|grant|create policy|comment on)\b/.test(s);
}
