#!/usr/bin/env node
import assert from "node:assert/strict";
import { Client } from "pg";

const PROJECT_REF = "jbymleftneggcgutlcqu";
const REQUIRED = {
  creator: { accountType: "independent_creator", internalRole: null, membershipRole: null },
  studio_owner: { accountType: "studio", internalRole: null, membershipRole: "owner" },
  studio_admin: { accountType: "studio", internalRole: null, membershipRole: "admin" },
  producer: { accountType: "studio", internalRole: null, membershipRole: "producer" },
  dit: { accountType: "studio", internalRole: null, membershipRole: "dit" },
  buyer: { accountType: "buyer", internalRole: null, membershipRole: null },
  admin: { accountType: "platform_admin", internalRole: "admin", membershipRole: null },
  legal_reviewer: { accountType: "platform_admin", internalRole: "legal_reviewer", membershipRole: null },
  qc_reviewer: { accountType: "platform_admin", internalRole: "qc_reviewer", membershipRole: null },
  finance: { accountType: "platform_admin", internalRole: "finance", membershipRole: null },
  super_admin: { accountType: "independent_creator", internalRole: "super_admin", membershipRole: null },
};

function requiredEnv(env, key) {
  const value = env[key]?.trim();
  if (!value) throw new Error(`BLOCKED: ${key} is required; no database query was run.`);
  return value;
}

function parseDatabaseUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error("BLOCKED: DATABASE_URL is invalid."); }
  if (!["postgres:", "postgresql:"].includes(url.protocol)) {
    throw new Error("BLOCKED: DATABASE_URL must use PostgreSQL.");
  }
  const direct = url.hostname === `db.${PROJECT_REF}.supabase.co`;
  const poolerUser = decodeURIComponent(url.username);
  const pooled = url.hostname.endsWith(".pooler.supabase.com") && poolerUser.includes(PROJECT_REF);
  if (!direct && !pooled) throw new Error("BLOCKED: database host does not identify the approved Testing project.");
  return value;
}

function parseRoleEmails(raw) {
  let emails;
  try { emails = JSON.parse(raw); } catch { throw new Error("BLOCKED: BRIDGE_STAGING_ROLE_EMAILS_JSON must be valid JSON."); }
  const roles = Object.keys(REQUIRED);
  const missing = roles.filter((role) => typeof emails?.[role] !== "string" || !emails[role].trim());
  const extra = Object.keys(emails ?? {}).filter((role) => !roles.includes(role));
  if (missing.length || extra.length) {
    throw new Error(`BLOCKED: role email map mismatch. Missing: ${missing.join(", ") || "none"}; unexpected: ${extra.join(", ") || "none"}.`);
  }
  const normalized = Object.fromEntries(roles.map((role) => [role, emails[role].trim().toLowerCase()]));
  const values = Object.values(normalized);
  if (new Set(values).size !== values.length) {
    throw new Error("BLOCKED: every role must use a distinct email address and authenticated identity.");
  }
  return normalized;
}

async function main() {
  const env = process.env;
  if (env.BRIDGE_DATABASE_TARGET !== "staging") {
    throw new Error("BLOCKED: BRIDGE_DATABASE_TARGET must equal staging.");
  }
  const supabaseUrl = new URL(requiredEnv(env, "SUPABASE_URL"));
  if (supabaseUrl.protocol !== "https:" || supabaseUrl.hostname !== `${PROJECT_REF}.supabase.co`) {
    throw new Error("BLOCKED: SUPABASE_URL does not identify the approved Testing project.");
  }
  const connectionString = parseDatabaseUrl(requiredEnv(env, "DATABASE_URL"));
  const roleEmails = parseRoleEmails(requiredEnv(env, "BRIDGE_STAGING_ROLE_EMAILS_JSON"));

  const client = new Client({
    connectionString,
    ssl: { rejectUnauthorized: true },
    application_name: "bridge-staging-authenticated-role-readiness",
    connectionTimeoutMillis: 10000,
  });

  await client.connect();
  try {
    const project = await client.query("select current_database() as database_name, current_user as database_role");
    const rows = await client.query(
      `select
         expected.role_key,
         au.id::text as auth_user_id,
         au.email_confirmed_at is not null as email_confirmed,
         bp.user_id,
         bp.account_type,
         bp.internal_role,
         m.membership_role,
         m.status as membership_status,
         o.status as organization_status
       from jsonb_each_text($1::jsonb) as expected(role_key, email)
       left join auth.users au on lower(au.email) = lower(expected.email)
       left join public.bridge_profiles bp on bp.user_id = au.id::text
       left join public.bridge_organization_memberships m
         on m.user_id = bp.user_id and m.status = 'active'
       left join public.bridge_organizations o
         on o.id = m.organization_id and o.status = 'active'
       order by expected.role_key`,
      [JSON.stringify(roleEmails)],
    );

    const byRole = new Map(rows.rows.map((row) => [row.role_key, row]));
    const failures = [];
    const authIds = new Set();
    for (const [role, expected] of Object.entries(REQUIRED)) {
      const row = byRole.get(role);
      if (!row?.auth_user_id) { failures.push(`${role}: Auth user missing`); continue; }
      if (!row.email_confirmed) failures.push(`${role}: email not confirmed`);
      if (!row.user_id) { failures.push(`${role}: Bridge profile missing`); continue; }
      if (authIds.has(row.auth_user_id)) failures.push(`${role}: Auth identity is reused by another role`);
      authIds.add(row.auth_user_id);
      if (row.account_type !== expected.accountType) failures.push(`${role}: account_type mismatch`);
      if ((row.internal_role ?? null) !== expected.internalRole) failures.push(`${role}: internal_role mismatch`);
      if (expected.membershipRole) {
        if (row.membership_role !== expected.membershipRole || row.membership_status !== "active" || row.organization_status !== "active") {
          failures.push(`${role}: active ${expected.membershipRole} Studio membership missing`);
        }
      } else if (row.membership_role && ["producer", "dit", "owner", "admin"].includes(row.membership_role)) {
        failures.push(`${role}: unexpected Studio membership attached`);
      }
    }

    const duplicateAuth = await client.query(
      `select lower(email) as email, count(*) as count
         from auth.users where lower(email) = any($1::text[])
         group by lower(email) having count(*) > 1`,
      [Object.values(roleEmails)],
    );
    if (duplicateAuth.rowCount) failures.push("duplicate Auth email rows detected");

    const report = {
      projectRef: PROJECT_REF,
      database: project.rows[0]?.database_name,
      checkedRoles: Object.keys(REQUIRED),
      distinctAuthenticatedIdentities: authIds.size,
      result: failures.length ? "BLOCKED" : "PASS",
      failures,
    };
    console.log(JSON.stringify(report, null, 2));
    if (failures.length) process.exitCode = 1;
    else console.log("PASS: every role has a distinct confirmed Auth identity and the expected Testing-only Bridge profile/membership.");
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
