import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");

test("missing Bridge profiles fall back to onboarding without granting access", () => {
  const session = read("./session.ts");
  assert.match(session, /if \(!actor\)\s*\{\s*return \{ userId: context\.userId, profile: null, home: "\/onboarding" \};/);
  assert.match(session, /if \(!actor\) throw new Error\("Profile required"\)/);
});

test("authenticated profiles route through the server-resolved workspace home", () => {
  const session = read("./session.ts");
  const onboarding = read("../../routes/onboarding.tsx");
  assert.match(session, /profile: actor, home: workspaceHome\(actor\)/);
  assert.match(onboarding, /const home = sessionQ\.data\?\.profile \? sessionQ\.data\.home : null/);
  assert.match(onboarding, /if \(home\) goHome\(home, navigate\)/);
});

test("dashboard access is enforced server-side for verified super admins", () => {
  const session = read("./session.ts");
  const rbac = read("./rbac.ts");
  assert.match(session, /if \(!canAccessDashboard\(actor\)\) throw new Error\("Super admin access required"\)/);
  assert.match(rbac, /return actor\.emailVerified && actor\.internalRole === "super_admin"/);
});

test("public onboarding does not silently treat a missing profile as an admin session", () => {
  const onboarding = read("../../routes/onboarding.tsx");
  assert.match(onboarding, /if \(!user\) return <RedirectToSignIn \/>/);
  assert.match(onboarding, /if \(home\) goHome\(home, navigate\)/);
  assert.doesNotMatch(onboarding, /internal_role\s*=\s*["']super_admin["']/);
});

test("public signup role selector is accessible and limited to supported public roles", () => {
  const signup = read("../../routes/signup.tsx");
  assert.match(signup, /role="radiogroup"/);
  assert.match(signup, /type="radio"/);
  assert.match(signup, /publicAccountTypeFrom\(search\.role\)/);
  assert.match(signup, /Investor access/);
});

test("onboarding preserves the signup-selected role and fails closed for unsupported roles", () => {
  const onboarding = read("../../routes/onboarding.tsx");
  assert.match(onboarding, /publicAccountTypeFrom\(signupAccountTypeHint\)/);
  assert.match(read("../../lib/auth/use-current-user.ts"), /signupAccountTypeHint/);
  assert.match(onboarding, /if \(signupAccountType\) setAccountType\(signupAccountType\)/);
  assert.match(onboarding, /if \(unsupportedSignupRole\)/);
});

test("the server rejects direct Investor onboarding without a reviewed access path", () => {
  const profiles = read("./profiles.ts");
  assert.match(profiles, /data\.accountType === "investor"[\s\S]{0,120}Investor access requires a reviewed access request/);
});

test("investor CTA requests reviewed access instead of silently signing up as Creator", () => {
  const home = read("../../routes/index.tsx");
  assert.match(home, /to="\/contact"/);
  assert.match(home, /Request Investor Access/);
  assert.doesNotMatch(home, /search=\{\{ role: "investor" \}\}/);
});

test("shared title workspace has an explicit role gate and Studio list scope", () => {
  const workspace = read("../../routes/workspace.tsx");
  const gate = read("../../components/bridge/gate.tsx");
  const titles = read("./titles.ts");
  const rbac = read("./rbac.ts");
  assert.match(workspace, /<RequireBridge allow="workspace">/);
  assert.match(gate, /allow === "workspace" && !canAccessTitleWorkspace\(profile\)/);
  assert.match(rbac, /export function canAccessTitleWorkspace\(actor: Actor\)/);
  assert.match(titles, /bridge_organization_memberships/);
  assert.match(titles, /owner_organization_id = \$\{orgId\}/);
  assert.doesNotMatch(titles, /lower\(trim\(organization_name\)\)/);
  const assets = read("./assets.ts");
  const workflow = read("./workflow.ts");
  assert.match(assets, /canOperateOnTitle\(actor, title, "asset.sign_upload", "asset.sign_upload"\)/);
  assert.match(workflow, /owner_organization_id/);
  assert.match(workflow, /canOperateOnTitle\(/);
  assert.match(titles, /canReadTitle\(actor, title\)/);
  assert.match(titles, /canMutateTitle\(actor, title, "title.update_own", "title.license"\)/);
  const migration = read("../../../migrations/0021_bridge_organizations.sql");
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /revoke all privileges on table bridge_organization_memberships from (?:public,\s*)?anon, authenticated/i);
  const profiles = read("./profiles.ts");
  assert.match(profiles, /insert into bridge_organization_memberships/);
});

test("Open Titles permits authorised internal catalog readers without weakening role gates", () => {
  const gate = read("../../components/bridge/gate.tsx");
  const rbac = read("./rbac.ts");

  // The workspace gate is the single authority for Creator/Studio ownership
  // and internal title-catalog read permission.
  assert.match(gate, /allow === "workspace" && !canAccessTitleWorkspace\(profile\)/);
  assert.match(gate, /allow !== "workspace"/);
  assert.match(rbac, /if \(actor\.internalRole\) return hasPermission\(actor, "title\.read_catalog"\)/);
  assert.match(rbac, /actor\.internalRole === "super_admin"/);
});


test("Studio account can hold a separate Super Admin grant and routes only to the internal desk", () => {
  const rbac = read("./rbac.ts");
  const session = read("./session.ts");

  // Internal grants are independent of the public account type. The account
  // type does not confer Studio access when the organization scope is absent.
  assert.match(rbac, /export function isValidInternalRoleAssignment\(_accountType: AccountType, internalRole: InternalRole \| null\): boolean \{\s*return internalRole === null \|\| Object\.hasOwn\(INTERNAL_PERMISSIONS, internalRole\);/);
  assert.match(session, /if \(!isValidInternalRoleAssignment\(r\.account_type as AccountType, internalRole\)\)\s*\{/);
  assert.match(rbac, /if \(actor\.internalRole === "super_admin"\) return "\/internal";/);
  assert.match(rbac, /if \(actor\.internalRole\) return "\/internal";/);
});


test("Super Admin cannot enter public account workspaces through the Studio account type", () => {
  const gate = read("../../components/bridge/gate.tsx");
  const studio = read("../../routes/studio.tsx");
  const creator = read("../../routes/creator.tsx");
  const buyer = read("../../routes/buyer.tsx");
  const rbac = read("./rbac.ts");

  // Each public workspace route uses the shared role-aware gate. Any explicit
  // internal grant blocks account-type access, even when accountType is studio.
  assert.match(studio, /<RequireBridge allow="studio">/);
  assert.match(creator, /<RequireBridge allow="creator">/);
  assert.match(buyer, /<RequireBridge allow="buyer">/);
  assert.match(gate, /if \(allow && allow !== "internal" && allow !== "super_admin" && allow !== "workspace" && \(profile\.internalRole \|\| profile\.accountType !==/);
  assert.match(rbac, /if \(actor\.internalRole === "super_admin"\) return "\/internal";/);
});

test("Studio owner retains Studio access only with no internal grant and a valid organization membership", () => {
  const gate = read("../../components/bridge/gate.tsx");
  const session = read("./session.ts");

  // Public Studio access is still account-type based for non-staff profiles.
  assert.match(gate, /profile\.internalRole \|\| profile\.accountType !==/);
  assert.match(session, /m\.status = 'active'/);
  assert.match(session, /actor\.organizationId = memberships\[0\]\?\.organization_id \?\? null/);
});

test("DIT ingest operations require a resolved Studio organization scope, not account type alone", () => {
  const dit = read("./dit-agent.ts");
  const session = read("./session.ts");

  assert.match(session, /m\.status = 'active'/);
  assert.match(session, /actor\.organizationId = memberships\[0\]\?\.organization_id \?\? null/);
  assert.match(dit, /actor\.organizationId!/);
  assert.match(dit, /requireSession\(sql, data\.sessionId, actor\.organizationId!/);
});
