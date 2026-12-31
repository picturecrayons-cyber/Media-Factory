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
  assert.match(rbac, /actor\.internalRole !== "legal_reviewer" && hasPermission\(actor, "title\.read_catalog"\)/);
  assert.match(rbac, /actor\.internalRole === "super_admin"/);
});


test("Legal Desk is a narrow verified role boundary, not Admin Workstations access", () => {
  const rbac = read("./rbac.ts");
  const gate = read("../../components/bridge/gate.tsx");
  const shell = read("../../components/bridge/shell.tsx");
  const legal = read("../../routes/admin/legal.tsx");
  assert.match(rbac, /export function canAccessLegalDesk\(actor: Actor\)/);
  assert.match(rbac, /actor\.internalRole === "legal_reviewer" \|\| actor\.internalRole === "super_admin"/);
  assert.match(rbac, /return canAccessAdminWorkstations\(actor\) \|\| hasPermission\(actor, "title\.rights_review"\)/);
  assert.match(gate, /allow === "legal" && !canAccessLegalDesk\(profile\)/);
  assert.match(shell, /\/admin\/legal/);
  assert.match(legal, /getLegalDeskOverview/);
  assert.match(legal, /recordBridgeLegalEvidenceReview/);
  assert.match(legal, /requestLegalEvidenceDocumentDownload/);
  assert.match(legal, /Open verified document/);
  assert.match(legal, /reviewConfirmed/);
  assert.match(legal, /I opened and personally inspected this source document/);
});

test("Super Admin solo Legal mode preserves real actor attribution and publication separation", () => {
  const licensing = read("./title-licensing.ts");
  const legal = read("../../routes/admin/legal.tsx");
  assert.match(licensing, /const soloOperatorLegalMode = data\.soloOperatorLegalMode === true/);
  assert.match(licensing, /actedAsRole: soloOperatorLegalMode \? "legal_reviewer"/);
  assert.match(licensing, /finalAuthorizationRole: "super_admin"/);
  assert.match(licensing, /soloOperatorMode: soloOperatorLegalMode/);
  assert.match(legal, /Super Admin acts as Legal Reviewer under the Solo-Operator Rule/);
  assert.match(legal, /Loop publication authorization remains a separate, unissued gate/);
});

test("Legal Desk clearance requires owner acceptance, linked verified evidence, scope, window, reason and confirmation", () => {
  const legal = read("../../routes/admin/legal.tsx");
  const licensing = read("./title-licensing.ts");
  assert.match(legal, /active\.license_status === "OWNER_ACCEPTED"/);
  assert.match(legal, /evidenceType/);
  assert.match(legal, /grant\.territories/);
  assert.match(legal, /grantWindowValid/);
  assert.match(legal, /confirmed/);
  assert.match(legal, /reason\.trim\(\)\.length < 8/);
  assert.match(legal, /"UNLINKED"/);
  assert.match(legal, /"UNVERIFIED"/);
  assert.match(legal, /"CONFLICT"/);
  assert.match(legal, /"EXPIRED"/);
  assert.match(licensing, /Overlapping territory\/language rights grant exists/);
  assert.match(licensing, /sourceEvidenceRefs: \[agreementDocument\.id,\s*ownershipDocument\.id,\s*\.\.\.languageSpecificEvidenceRefs\]/);
  assert.match(licensing, /soloOperatorLegalMode: z\.boolean\(\)\.default\(false\)/);
  assert.match(licensing, /TELUGU_RIGHTS_CONFIRMATION/);
  assert.match(legal, /Telugu-specific rights evidence/);
  assert.match(licensing, /where l0\.title_id=t\.id/);
  assert.match(legal, /g\.id === active\.rights_grant_id/);
});

test("Legal Reviewer has no broad catalog permission or workstation navigation", () => {
  const rbac = read("./rbac.ts");
  const internal = read("../../routes/internal.tsx");
  const shell = read("../../components/bridge/shell.tsx");
  assert.doesNotMatch(rbac.match(/legal_reviewer: \[[\s\S]*?\],/)?.[0] ?? "", /title\.read_catalog/);
  assert.match(rbac, /actor\.internalRole !== "legal_reviewer" && hasPermission\(actor, "title\.read_catalog"\)/);
  assert.match(internal, /Legal Clearance Desk/);
  assert.doesNotMatch(internal.match(/function LegalHome[\s\S]*?function InternalBody/)?.[0] ?? "", /admin\/workstations|\/workspace/);
  assert.match(shell, /actor\.internalRole === "legal_reviewer"/);
});

test("Legal Desk document access is assigned, verified, short-lived and audited", () => {
  const licensing = read("./title-licensing.ts");
  assert.match(licensing, /requestLegalEvidenceDocumentDownload/);
  assert.match(licensing, /belongsToTitleOwner/);
  assert.match(licensing, /ownerScopeValid/);
  assert.match(licensing, /document\.status !== "VERIFIED" \|\| document\.revoked_at/);
  assert.match(licensing, /reviewer_role='LEGAL' and status='ACTIVE'/);
  assert.match(licensing, /signDownload\(\{ key: document\.storage_key, expiresIn: 300 \}\)/);
  assert.match(licensing, /legal\.evidence_document_download_signed/);
});

test("Telugu language scope cannot clear without a separate verified Telugu rights confirmation", () => {
  const licensing = read("./title-licensing.ts");
  const legal = read("../../routes/admin/legal.tsx");
  assert.match(licensing, /TELUGU_RIGHTS_CONFIRMATION/);
  assert.match(licensing, /Telugu clearance is blocked/);
  assert.match(licensing, /grant\.status !== "DRAFT"/);
  assert.match(licensing, /rightsGrantValidityChanged: false/);
  assert.match(legal, /Attach Telugu rights evidence/);
  assert.match(legal, /Telugu-specific rights evidence/);
});

test("Legal Desk collects QC context but keeps it a separate gate", () => {
  const licensing = read("./title-licensing.ts");
  const legal = read("../../routes/admin/legal.tsx");
  assert.match(licensing, /from bridge_qc_cases q where q\.title_id=t\.id/);
  assert.match(legal, /QC state:/);
  assert.doesNotMatch(legal, /label: "QC state"/);
});

test("Legal Reviewer UUID actor IDs are cast to text for assignment and independent-review SQL", () => {
  const licensing = read("./title-licensing.ts");
  const workflow = read("./workflow.ts");
  const sources = [licensing, workflow];
  for (const source of sources) {
    assert.doesNotMatch(source, /reviewer_user_id\s*=\s*\$\{actor\.userId\}(?!::text)/);
    assert.doesNotMatch(source, /latest\.reviewer_user_id\s*<>\s*\$\{actor\.userId\}(?!::text)/);
  }
  assert.match(licensing, /reviewer_user_id = \$\{actor\.userId\}::text/);
  assert.match(licensing, /latest\.reviewer_user_id <> \$\{actor\.userId\}::text/);
  assert.match(workflow, /latest\.reviewer_user_id <> \$\{actor\.userId\}::text/);
  assert.match(workflow, /reviewer_user_id=\$\{actor\.userId\}::text/);
});


test("Bridge header keeps account controls fixed while primary navigation scrolls", () => {
  const shell = read("../../components/bridge/shell.tsx");
  assert.match(shell, /Primary navigation" className="hidden min-w-0 flex-1 items-center gap-1 overflow-x-auto xl:flex"/);
  assert.match(shell, /Compact primary navigation" className="flex gap-1 overflow-x-auto border-t border-line px-4 py-2 xl:hidden"/);
  assert.match(shell, /className="ml-auto flex shrink-0 items-center gap-2 sm:gap-3"/);
  assert.match(shell, /hidden text-sm font-semibold text-muted transition hover:text-fg 2xl:inline/);
});
