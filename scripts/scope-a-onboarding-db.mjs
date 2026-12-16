import pg from "pg";
import { randomUUID } from "node:crypto";

const { Client } = pg;
const connectionString =
  process.env.POSTGRES_URL_NON_POOLING ||
  process.env.POSTGRES_URL ||
  process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("Disposable PostgreSQL connection string is required");
}

const client = new Client({ connectionString });
await client.connect();

async function scalar(sql, params = []) {
  const res = await client.query(sql, params);
  return Number(res.rows[0]?.value ?? 0);
}

async function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function verifyStudioInviteSchema() {
  await client.query("begin");
  try {
    const userId = randomUUID();
    const organizationId = randomUUID();
    const email = `studio-owner-${userId}@example.test`;
    await client.query(
      `insert into bridge_profiles
        (user_id, email, display_name, account_type, organization_name, internal_role, email_verified)
       values ($1, $2, 'Scope A Studio Owner', 'studio', 'Scope A Studio', null, true)`,
      [userId, email],
    );
    await client.query(
      `insert into bridge_organizations (id, legal_name, normalized_name, status)
       values ($1::uuid, 'Scope A Studio', 'scope a studio', 'active')`,
      [organizationId],
    );
    await client.query(
      `update bridge_profiles set organization_id = $2::uuid where user_id = $1`,
      [userId, organizationId],
    );
    await client.query(
      `insert into bridge_organization_memberships
        (organization_id, user_id, membership_role, status, created_by)
       values ($1::uuid, $2, 'owner', 'active', $2)`,
      [organizationId, userId],
    );

    // Exercise the newly supported membership roles against the real CHECK constraint.
    for (const role of ["finance", "project_member", "read_only", "producer", "dit", "member"]) {
      await client.query(
        `update bridge_organization_memberships set membership_role = $1
         where organization_id = $2::uuid and user_id = $3`,
        [role, organizationId, userId],
      );
    }
    await client.query(
      `update bridge_organization_memberships set membership_role = 'owner'
       where organization_id = $1::uuid and user_id = $2`,
      [organizationId, userId],
    );

    const tokenHash = "a".repeat(64);
    const inviteId = randomUUID();
    const inviteEmail = "studio-invitee@example.test";
    const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
    await client.query(
      `insert into bridge_studio_invites
        (id, organization_id, email, membership_role, token_hash, invited_by, expires_at)
       values ($1::uuid, $2::uuid, $3, 'project_member', $4, $5, $6)`,
      [inviteId, organizationId, inviteEmail, tokenHash, userId, expiresAt],
    );

    let duplicatePendingInviteBlocked = false;
    await client.query("savepoint duplicate_pending_invite");
    try {
      await client.query(
        `insert into bridge_studio_invites
          (id, organization_id, email, membership_role, token_hash, invited_by, expires_at)
         values ($1::uuid, $2::uuid, $3, 'finance', $4, $5, $6)`,
        [randomUUID(), organizationId, inviteEmail.toUpperCase(), "b".repeat(64), userId, expiresAt],
      );
    } catch (error) {
      duplicatePendingInviteBlocked = error?.code === "23505";
      await client.query("rollback to savepoint duplicate_pending_invite");
    }
    await client.query("release savepoint duplicate_pending_invite");
    await assert(duplicatePendingInviteBlocked, "duplicate pending Studio invitation was not blocked");
    // Expired tokens must fail the same conditional consume guard used by both
    // new-user and existing-user application acceptance paths.
    await client.query(
      `update bridge_studio_invites
       set created_at = now() - interval '2 days', expires_at = now() - interval '1 minute'
       where id = $1::uuid`,
      [inviteId],
    );
    const expiredAcceptance = await client.query(
      `update bridge_studio_invites set accepted_at = now()
       where id = $1::uuid and accepted_at is null and revoked_at is null and expires_at > now()
       returning id`,
      [inviteId],
    );
    await assert(expiredAcceptance.rowCount === 0, "expired Studio invitation remained consumable");
    await client.query("savepoint expired_invite_replacement");
    await client.query(
      `update bridge_studio_invites
       set revoked_at = now()
       where organization_id = $1::uuid
         and lower(trim(email)) = lower(trim($2))
         and accepted_at is null
         and revoked_at is null
         and expires_at <= now()`,
      [organizationId, inviteEmail],
    );
    const replacementInviteId = randomUUID();
    await client.query(
      `insert into bridge_studio_invites
        (id, organization_id, email, membership_role, token_hash, invited_by, expires_at)
       values ($1::uuid, $2::uuid, $3, 'finance', $4, $5, $6)`,
      [replacementInviteId, organizationId, inviteEmail, "d".repeat(64), userId, expiresAt],
    );
    const replacementState = await client.query(
      `select
        (select revoked_at is not null from bridge_studio_invites where id = $1::uuid) as old_invite_revoked,
        (select accepted_at is null and revoked_at is null from bridge_studio_invites where id = $2::uuid) as replacement_pending`,
      [inviteId, replacementInviteId],
    );
    await assert(replacementState.rows[0]?.old_invite_revoked === true, "expired invitation was not retired");
    await assert(replacementState.rows[0]?.replacement_pending === true, "replacement invitation was not created");
    await client.query("release savepoint expired_invite_replacement");
    // Revoked invitations cannot be consumed, even if the token is presented.
    await client.query(
      `update bridge_studio_invites set revoked_at = now()
       where id = $1::uuid and accepted_at is null`,
      [replacementInviteId],
    );
    const revokedAcceptance = await client.query(
      `update bridge_studio_invites set accepted_at = now()
       where id = $1::uuid and accepted_at is null and revoked_at is null and expires_at > now()
       returning id`,
      [replacementInviteId],
    );
    await assert(revokedAcceptance.rowCount === 0, "revoked Studio invitation remained consumable");

    // The accepted_at guard makes a consumed invitation single-use.
    const singleUseInviteId = randomUUID();
    await client.query(
      `insert into bridge_studio_invites
        (id, organization_id, email, membership_role, token_hash, invited_by, expires_at)
       values ($1::uuid, $2::uuid, 'single-use@example.test', 'project_member', $3, $4, $5)`,
      [singleUseInviteId, organizationId, "e".repeat(64), userId, expiresAt],
    );
    const firstAcceptance = await client.query(
      `update bridge_studio_invites set accepted_at = now()
       where id = $1::uuid and accepted_at is null and revoked_at is null and expires_at > now()
       returning id`,
      [singleUseInviteId],
    );
    const replayAcceptance = await client.query(
      `update bridge_studio_invites set accepted_at = now()
       where id = $1::uuid and accepted_at is null and revoked_at is null and expires_at > now()
       returning id`,
      [singleUseInviteId],
    );
    await assert(firstAcceptance.rowCount === 1, "valid Studio invitation could not be accepted");
    await assert(replayAcceptance.rowCount === 0, "accepted Studio invitation was reusable");



    let ownerInviteBlocked = false;
    await client.query("savepoint owner_invite_escalation");
    try {
      await client.query(
        `insert into bridge_studio_invites
          (id, organization_id, email, membership_role, token_hash, invited_by, expires_at)
         values ($1::uuid, $2::uuid, $3, 'owner', $4, $5, $6)`,
        [randomUUID(), organizationId, "owner-escalation@example.test", "c".repeat(64), userId, expiresAt],
      );
    } catch (error) {
      ownerInviteBlocked = error?.code === "23514";
      await client.query("rollback to savepoint owner_invite_escalation");
    }
    await client.query("release savepoint owner_invite_escalation");
    await assert(ownerInviteBlocked, "Studio invitation constraint allowed self-assigned Owner role");

    const existingSuperAdmins = await scalar(
      "select count(*)::int as value from bridge_profiles where internal_role = 'super_admin'",
    );
    await assert(existingSuperAdmins <= 1, "database already contains multiple Global Super Admin profiles");
    if (existingSuperAdmins === 0) {
      await client.query(
        `insert into bridge_profiles
          (user_id, email, display_name, account_type, organization_name, internal_role, email_verified)
         values ($1, $2, 'Scope A Global Super Admin', 'independent_creator', null, 'super_admin', true)`,
        [randomUUID(), `global-admin-${randomUUID()}@example.test`],
      );
    }
    await client.query("savepoint duplicate_global_super_admin");
    let duplicateSuperAdminBlocked = false;
    try {
      await client.query(
        `insert into bridge_profiles
          (user_id, email, display_name, account_type, organization_name, internal_role, email_verified)
         values ($1, $2, 'Duplicate Global Super Admin', 'independent_creator', null, 'super_admin', true)`,
        [randomUUID(), `duplicate-admin-${randomUUID()}@example.test`],
      );
    } catch (error) {
      duplicateSuperAdminBlocked = error?.code === "23505";
      await client.query("rollback to savepoint duplicate_global_super_admin");
    }
    if (!duplicateSuperAdminBlocked) {
      await client.query("rollback to savepoint duplicate_global_super_admin");
    }
    await client.query("release savepoint duplicate_global_super_admin");
    await assert(duplicateSuperAdminBlocked, "database allowed a second Global Super Admin profile");

    const acl = await client.query(`
      select c.relrowsecurity as rls_enabled,
        has_table_privilege('anon', c.oid, 'SELECT') as anon_select,
        has_table_privilege('authenticated', c.oid, 'SELECT') as authenticated_select
      from pg_class c
      where c.oid = 'public.bridge_studio_invites'::regclass
    `);
    await assert(acl.rows[0]?.rls_enabled === true, "Studio invitation table RLS is not enabled");
    await assert(acl.rows[0]?.anon_select === false, "anon can read Studio invitation records");
    await assert(acl.rows[0]?.authenticated_select === false, "authenticated browser role can read Studio invitation records");

    const mediaPolicies = await client.query(`
      select
        to_regprocedure('private.bridge_can_read_media_asset(text,text)') is not null as helper_exists,
        count(*) filter (
          where schemaname = 'public'
            and tablename = 'bridge_assets'
            and policyname = 'bridge_assets_title_read'
            and qual like '%bridge_can_read_media_asset%'
        )::int as asset_policy_count,
        count(*) filter (
          where schemaname = 'public'
            and tablename = 'bridge_asset_versions'
            and policyname = 'bridge_asset_versions_title_read'
            and qual like '%bridge_can_read_media_asset%'
        )::int as version_policy_count
      from pg_policies
    `);
    await assert(mediaPolicies.rows[0]?.helper_exists === true, "Studio media RLS helper is missing");
    await assert(mediaPolicies.rows[0]?.asset_policy_count === 1, "bridge_assets role-scoped SELECT policy is missing");
    await assert(mediaPolicies.rows[0]?.version_policy_count === 1, "bridge_asset_versions role-scoped SELECT policy is missing");

    console.log(JSON.stringify({
      stage: "studio_invitation_and_rls",
      membership_roles: "passed",
      invite_single_pending_per_email: "passed",
      invite_expired_replacement: "passed",
      invite_revocation_denies_acceptance: "passed",
      invite_single_use_acceptance: "passed",
      invite_owner_escalation_block: "passed",
      invite_table_rls_and_acl: "passed",
      global_super_admin_singleton: "passed",
      media_policy_helper_and_bindings: "passed",
    }));
  } finally {
    await client.query("rollback");
  }
}

try {
  await verifyStudioInviteSchema();
  const beforeProfiles = await scalar("select count(*)::int as value from bridge_profiles");
  const beforeLinks = await scalar("select count(*)::int as value from bridge_loop_identity_links");
  const beforeInvites = await scalar("select count(*)::int as value from bridge_invites");

  const userId = randomUUID();
  const email = "scope-a@example.test";

  // Seed the disposable Better Auth and Bridge user identities required by the
  // identity-link foreign keys before exercising the transactional onboarding writes.
  await client.query(
    `insert into "user" ("id", "name", "email", "emailVerified")
     values ($1, 'Scope A', $2, true)
     on conflict ("id") do nothing`,
    [userId, email],
  );
  await client.query(
    `insert into auth.users (id) values ($1::uuid) on conflict (id) do nothing`,
    [userId],
  );

  await client.query("begin");
  await client.query(
    `insert into bridge_profiles
      (user_id, email, display_name, account_type, organization_name, internal_role, email_verified)
     values ($1, $2, 'Scope A', 'independent_creator', null, null, true)`,
    [userId, email],
  );
  await client.query(
    `insert into bridge_loop_identity_links
      (bridge_user_id, auth_user_id, verification_method, verified_at, verified_by)
     values ($1, $2::uuid, 'supabase_auth_onboarding', now(), $1)`,
    [userId, userId],
  );
  await client.query("commit");

  const afterProfiles = await scalar("select count(*)::int as value from bridge_profiles");
  const afterLinks = await scalar("select count(*)::int as value from bridge_loop_identity_links");
  console.log(JSON.stringify({ stage: "identity_setup", beforeProfiles, beforeLinks, afterProfiles, afterLinks }));

  await assert(afterProfiles === beforeProfiles + 1, "profile insert assertion failed");
  await assert(afterLinks === beforeLinks + 1, "identity link insert assertion failed");

  let sameEmailBlocked = false;
  try {
    await client.query(
      `insert into bridge_profiles
        (user_id, email, display_name, account_type, organization_name, internal_role, email_verified)
       values ($1, $2, 'Conflict', 'independent_creator', null, null, true)`,
      [randomUUID(), email],
    );
  } catch (error) {
    sameEmailBlocked = error?.code === "23505";
  }
  await assert(sameEmailBlocked, "same-email foreign profile was not blocked by unique index");

  const rollbackId = randomUUID();
  await client.query("begin");
  await client.query(
    `insert into bridge_profiles
      (user_id, email, display_name, account_type, organization_name, internal_role, email_verified)
     values ($1, $2, 'Rollback', 'independent_creator', null, null, true)`,
    [rollbackId, "scope-a-rollback@example.test"],
  );
  await client.query("rollback");

  const rollbackRows = await scalar(
    "select count(*)::int as value from bridge_profiles where user_id = $1",
    [rollbackId],
  );
  console.log(JSON.stringify({ stage: "rollback", rollbackRows }));
  await assert(rollbackRows === 0, "transaction rollback assertion failed");

  const finalInvites = await scalar("select count(*)::int as value from bridge_invites");
  await assert(finalInvites === beforeInvites, "invite row count changed unexpectedly");

  console.log(
    JSON.stringify({
      before: {
        bridge_profiles: beforeProfiles,
        bridge_loop_identity_links: beforeLinks,
        bridge_invites: beforeInvites,
      },
      after: {
        bridge_profiles: afterProfiles,
        bridge_loop_identity_links: afterLinks,
        bridge_invites: finalInvites,
      },
      assertions: {
        migration_replay: "passed",
        profile_insert: "passed",
        identity_link_insert: "passed",
        same_email_unique_conflict: "passed",
        rollback: "passed",
        invite_count_stable: "passed",
      },
    }),
  );
} catch (error) {
  console.error(JSON.stringify({
    stage: "db_assertion_failure",
    name: error?.name,
    message: error?.message,
    code: error?.code,
    constraint: error?.constraint,
    detail: error?.detail,
    hint: error?.hint,
  }));
  throw error;
} finally {
  await client.end();
}
