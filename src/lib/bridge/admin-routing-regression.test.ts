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


test("new workspace onboarding requires versioned legal consent and audits acceptance", () => {
  const profiles = read("./profiles.ts");
  const onboarding = read("../../routes/onboarding.tsx");
  const signup = read("../../routes/signup.tsx");

  assert.match(profiles, /legalConsent: z\.object\(\{[\s\S]*termsVersion: z\.literal\("2026-11-27"\)[\s\S]*privacyVersion: z\.literal\("2026-11-27"\)[\s\S]*rightsDeclarationVersion: z\.literal\("2026-12-11"\)/);
  assert.match(profiles, /action: "legal\.consent\.accepted"/);
  assert.match(profiles, /\}, tx\);/);
  assert.match(onboarding, /if \(!legalAccepted\)/);
  assert.equal((onboarding.match(/legalConsent:/g) ?? []).length, 2);
  assert.match(signup, /Required acknowledgements/);
  assert.match(signup, /rightsDeclarationAccepted/);
});

test("public Legal Centre and account access pages are present", () => {
  const legal = read("../../routes/legal.tsx");
  const access = read("../../routes/access.tsx");
  const about = read("../../routes/about.tsx");
  const workflow = read("../../routes/workflow.tsx");
  const copyright = read("../../routes/copyright.tsx");
  const refund = read("../../routes/refund.tsx");
  const cookies = read("../../routes/cookies.tsx");
  const rights = read("../../routes/rights.tsx");
  const help = read("../../routes/help.tsx");

  for (const source of [legal, access, about, workflow, copyright, refund, cookies, rights, help]) {
    assert.match(source, /createFileRoute\(/);
  }
  assert.match(legal, /Privacy Policy/);
  assert.match(legal, /Terms of Use/);
  assert.match(access, /Investor/);
  assert.match(access, /Legal Reviewer/);
});
