import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { ModuleKind, transpileModule } from "typescript";
import { PGlite } from "@electric-sql/pglite";
import { z } from "zod";

const organizationId = "11111111-1111-4111-8111-111111111111";
const otherOrganizationId = "22222222-2222-4222-8222-222222222222";
const ids = {
  owner: "test-owner-0001",
  admin: "test-admin-0001",
  admin2: "test-admin-0002",
  producer: "test-producer-01",
  member: "test-member-00001",
  dit: "test-dit-member-001",
  other: "test-other-org-001",
  reviewer: "test-reviewer-001",
};

type Actor = {
  userId: string;
  accountType: "studio";
  internalRole: null | "legal_reviewer";
  organizationId: string;
  emailVerified: boolean;
};
type Handler = (input: { context: { userId: string }; data: Record<string, unknown> }) => Promise<unknown>;

async function createHarness() {
  const db = new PGlite();
  await db.exec(`
    create table bridge_organizations(id uuid primary key, status text not null);
    create table bridge_profiles(
      user_id text primary key, account_type text not null, internal_role text,
      email_verified boolean not null, organization_id uuid, organization_name text, updated_at timestamptz not null default now()
    );
    create table bridge_organization_memberships(
      organization_id uuid not null, user_id text not null, membership_role text not null,
      status text not null, updated_at timestamptz not null default now(),
      primary key (organization_id, user_id)
    );
    create table bridge_studio_admin_permissions(
      organization_id uuid not null, user_id text not null, permission_key text not null,
      granted_by text not null, granted_at timestamptz not null default now(), revoked_at timestamptz,
      primary key (organization_id, user_id, permission_key)
    );
    create table bridge_audit_logs(
      actor_user_id text not null, action text not null, entity_type text not null,
      entity_id text, metadata jsonb not null default '{}'::jsonb
    );
    insert into bridge_organizations values
      ('${organizationId}', 'active'), ('${otherOrganizationId}', 'active');
  `);

  const actors = new Map<string, Actor>();
  const profiles = [
    [ids.owner, organizationId, null],
    [ids.admin, organizationId, null],
    [ids.admin2, organizationId, null],
    [ids.producer, organizationId, null],
    [ids.member, organizationId, null],
    [ids.dit, organizationId, null],
    [ids.other, otherOrganizationId, null],
    [ids.reviewer, organizationId, "legal_reviewer"],
  ] as const;
  for (const [userId, orgId, internalRole] of profiles) {
    actors.set(userId, {
      userId, accountType: "studio", internalRole, organizationId: orgId, emailVerified: true,
    });
    await db.query(
      "insert into bridge_profiles(user_id,account_type,internal_role,email_verified,organization_id) values ($1,'studio',$2,true,$3::uuid)",
      [userId, internalRole, orgId],
    );
  }
  await db.query(
    `insert into bridge_organization_memberships(organization_id,user_id,membership_role,status) values
      ($1::uuid,$2,'owner','active'), ($1::uuid,$3,'admin','active'), ($1::uuid,$4,'admin','active'), ($1::uuid,$5,'producer','active'),
      ($1::uuid,$6,'member','active'), ($1::uuid,$7,'dit','active'),
      ($1::uuid,$10,'member','active'), ($9::uuid,$8,'owner','active')`,
    [organizationId, ids.owner, ids.admin, ids.admin2, ids.producer, ids.member, ids.dit, ids.other, otherOrganizationId, ids.reviewer],
  );

  type Queryable = { query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: T[] }> };
  function adapt(queryable: Queryable): any {
    const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
      let text = strings[0];
      values.forEach((_, i) => { text += `$${i + 1}${strings[i + 1]}`; });
      return (await queryable.query(text, values)).rows;
    }) as any;
    sql.query = async (text: string, params: unknown[] = []) => (await queryable.query(text, params)).rows;
    sql.transaction = async (fn: (tx: any) => Promise<unknown>) =>
      db.transaction(async (tx) => fn(adapt(tx)));
    return sql;
  }
  const sql = adapt(db);
  await db.query("insert into bridge_studio_admin_permissions(organization_id,user_id,permission_key,granted_by) values ($1::uuid,$2,$3,$4)", [organizationId, ids.admin, "studio.members.manage_operational", ids.owner]);

  const handlers: Handler[] = [];
  const builder = () => {
    const current = {
      middleware: () => current,
      validator: () => current,
      handler: (fn: Handler) => { handlers.push(fn); return fn; },
    };
    return current;
  };
  const modules: Record<string, unknown> = {
    "@tanstack/react-start": { createServerFn: builder },
    zod: { z },
    "@/lib/auth/middleware": { authMiddleware: {} },
    "@/lib/db": { getSql: async () => sql },
    "./audit": {
      writeAudit: async (opts: { actorUserId: string; action: string; entityType: string; entityId?: string; metadata?: object }, transaction: any) => {
        await transaction`insert into bridge_audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
          values (${opts.actorUserId},${opts.action},${opts.entityType},${opts.entityId ?? null},${JSON.stringify(opts.metadata ?? {})})`;
      },
    },
    "./guards": { assertNotDevUser: (userId: string) => { if (userId === "dev-user") throw new Error("Development identity denied"); } },
    "./session": {
      requireVerifiedActor: async (userId: string) => {
        const actor = actors.get(userId);
        if (!actor) throw new Error("No verified test session");
        return actor;
      },
    },
  };
  const source = readFileSync(new URL("./studio-membership-management.ts", import.meta.url), "utf8");
  const exports: Record<string, unknown> = {};
  runInNewContext(
    transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS } }).outputText,
    { exports, require: (name: string) => {
      assert.ok(name in modules, `Unexpected module import: ${name}`);
      return modules[name];
    } },
  );
  assert.equal(handlers.length, 4);
  return {
    db, handlers,
    call: (index: number, actorId: string, data: Record<string, unknown>) =>
      handlers[index]({ context: { userId: actorId }, data }),
    query: async <T = Record<string, unknown>>(text: string, params?: unknown[]) =>
      (await db.query<T>(text, params)).rows,
  };
}

const roleChange = (targetUserId: string, role: string, confirmation = "CONFIRM ROLE CHANGE") => ({
  targetUserId, role, reason: "Approved isolated test scenario", confirmation,
});
const accessChange = (targetUserId: string, status: string, confirmation = "CONFIRM ACCESS CHANGE") => ({
  targetUserId, status, reason: "Approved isolated test scenario", confirmation,
});
const transfer = (targetUserId: string) => ({
  targetUserId, reason: "Approved isolated ownership transfer test",
  confirmation: `TRANSFER OWNERSHIP TO ${targetUserId}`,
});


test("only the Studio Owner can grant or revoke scoped Admin permissions", async () => {
  const h = await createHarness();
  const input = {
    targetUserId: ids.admin,
    permission: "studio.production.assign",
    enabled: true,
    reason: "Delegate production task assignment",
    confirmation: "CONFIRM ADMIN PERMISSION CHANGE",
  };
  await assert.rejects(h.call(3, ids.admin, input), /Only the Studio Owner/);
  await h.call(3, ids.owner, input);
  const granted = await h.query("select permission_key from bridge_studio_admin_permissions where user_id=$1 and revoked_at is null", [ids.admin]);
  assert.ok(granted.some((row) => row.permission_key === "studio.production.assign"));
  await h.call(3, ids.owner, { ...input, enabled: false });
  const active = await h.query("select permission_key from bridge_studio_admin_permissions where user_id=$1 and permission_key=$2 and revoked_at is null", [ids.admin, "studio.production.assign"]);
  assert.equal(active.length, 0);
  await h.db.close();
});

test("verified owner can change a same-organization member role and writes an audit record", async () => {
  const h = await createHarness();
  try {
    await h.call(0, ids.owner, roleChange(ids.member, "producer"));
    const [membership] = await h.query<{ membership_role: string }>(
      "select membership_role from bridge_organization_memberships where user_id=$1 and organization_id=$2",
      [ids.member, organizationId],
    );
    assert.equal(membership.membership_role, "producer");
    const [audit] = await h.query<{ action: string; metadata: { fromRole: string; toRole: string } }>(
      "select action,metadata from bridge_audit_logs",
    );
    assert.equal(audit.action, "studio.membership.role_changed");
    assert.equal(audit.metadata.fromRole, "member");
    assert.equal(audit.metadata.toRole, "producer");
  } finally { await h.db.close(); }
});

test("admin cannot grant or change Admin access, and cannot change own role", async () => {
  const h = await createHarness();
  try {
    await assert.rejects(h.call(0, ids.admin, roleChange(ids.member, "admin")), /Only the Studio owner/);
    await assert.rejects(h.call(0, ids.admin, roleChange(ids.admin, "producer")), /own Studio role/);
    await assert.rejects(h.call(0, ids.admin, roleChange(ids.admin, "member")), /own Studio role/);
    const [membership] = await h.query<{ membership_role: string }>(
      "select membership_role from bridge_organization_memberships where user_id=$1 and organization_id=$2",
      [ids.member, organizationId],
    );
    assert.equal(membership.membership_role, "member");
    assert.equal((await h.query("select * from bridge_audit_logs")).length, 0);
  } finally { await h.db.close(); }
});

test("owner can suspend and reactivate a test member, then remove access permanently with audit history", async () => {
  const h = await createHarness();
  try {
    await h.call(1, ids.owner, accessChange(ids.member, "suspended"));
    await h.call(1, ids.owner, accessChange(ids.member, "active"));
    await h.call(1, ids.owner, accessChange(ids.member, "removed"));
    await assert.rejects(h.call(1, ids.owner, accessChange(ids.member, "active")), /Removed memberships cannot be reactivated/);
    const [membership] = await h.query<{ status: string }>(
      "select status from bridge_organization_memberships where user_id=$1 and organization_id=$2",
      [ids.member, organizationId],
    );
    assert.equal(membership.status, "removed");
    const audits = await h.query<{ action: string }>("select action from bridge_audit_logs order by action");
    assert.deepEqual(audits.map((row) => row.action).sort(), [
      "studio.membership.reactivated", "studio.membership.removed", "studio.membership.suspended",
    ].sort());
  } finally { await h.db.close(); }
});

test("admin cannot suspend or remove another Admin; owner protection and self-removal fail closed", async () => {
  const h = await createHarness();
  try {
    await assert.rejects(h.call(1, ids.admin, accessChange(ids.admin2, "suspended")), /Only the Studio owner/);
    await assert.rejects(h.call(1, ids.admin, accessChange(ids.admin2, "removed")), /Only the Studio owner/);
    await assert.rejects(h.call(1, ids.admin, accessChange(ids.owner, "suspended")), /owner must transfer/);
    await assert.rejects(h.call(1, ids.owner, accessChange(ids.owner, "removed")), /own account/);
    assert.equal((await h.query("select * from bridge_audit_logs")).length, 0);
  } finally { await h.db.close(); }
});

test("ownership transfer is owner-only, atomic, preserves one owner, and records audit", async () => {
  const h = await createHarness();
  try {
    await assert.rejects(h.call(2, ids.admin, transfer(ids.member)), /Only the current Studio owner/);
    await h.call(2, ids.owner, transfer(ids.admin));
    const rows = await h.query<{ user_id: string; membership_role: string }>(
      "select user_id,membership_role from bridge_organization_memberships where organization_id=$1 and status='active' order by user_id",
      [organizationId],
    );
    assert.equal(rows.filter((row) => row.membership_role === "owner").length, 1);
    assert.equal(rows.find((row) => row.user_id === ids.admin)?.membership_role, "owner");
    assert.equal(rows.find((row) => row.user_id === ids.owner)?.membership_role, "admin");
    const [audit] = await h.query<{ action: string; metadata: { previousOwnerUserId: string; newOwnerUserId: string } }>(
      "select action,metadata from bridge_audit_logs",
    );
    assert.equal(audit.action, "studio.ownership.transferred");
    assert.equal(audit.metadata.previousOwnerUserId, ids.owner);
    assert.equal(audit.metadata.newOwnerUserId, ids.admin);
  } finally { await h.db.close(); }
});

test("cross-organization and internal reviewer targets are rejected", async () => {
  const h = await createHarness();
  try {
    await assert.rejects(h.call(0, ids.owner, roleChange(ids.other, "producer")), /active member of this Studio organization/);
    await assert.rejects(h.call(0, ids.owner, roleChange(ids.reviewer, "producer")), /verified Studio account/);
    await assert.rejects(h.call(2, ids.owner, transfer(ids.reviewer)), /verified Studio account/);
    assert.equal((await h.query("select * from bridge_audit_logs")).length, 0);
  } finally { await h.db.close(); }
});

test("unverified sessions, development identities, and incorrect confirmations are rejected", async () => {
  const h = await createHarness();
  try {
    await assert.rejects(h.call(0, "unknown-test-user", roleChange(ids.member, "producer")), /No verified test session/);
    await assert.rejects(h.call(0, "dev-user", roleChange(ids.member, "producer")), /Development identity denied/);
    await assert.rejects(h.call(0, ids.owner, roleChange(ids.member, "producer", "yes")), /Explicit role-change confirmation/);
    await assert.rejects(h.call(1, ids.owner, accessChange(ids.member, "suspended", "yes")), /Explicit access-change confirmation/);
    await assert.rejects(h.call(2, ids.owner, { ...transfer(ids.member), confirmation: "transfer" }), /exact ownership-transfer confirmation/);
    assert.equal((await h.query("select * from bridge_audit_logs")).length, 0);
  } finally { await h.db.close(); }
});
