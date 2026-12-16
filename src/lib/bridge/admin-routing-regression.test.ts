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
  assert.match(titles, /t\.owner_account_type = 'studio'[\s\S]*t\.owner_organization_id = \$\{organizationId\}[\s\S]*m\.user_id = \$\{userId\}[\s\S]*m\.status = 'active'/);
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

test("Studio membership roles are server-resolved from an active organization membership", () => {
  const session = read("./session.ts");
  const rbac = read("./rbac.ts");
  assert.match(session, /m\.membership_role/);
  assert.match(session, /m\.status = 'active'/);
  assert.match(session, /actor\.membershipRole = .*membership_role/);
  assert.match(rbac, /STUDIO_ROLE_PERMISSIONS/);
  assert.match(rbac, /actor\.accountType === "studio"[\s\S]{0,180}actor\.membershipRole/);
  assert.match(rbac, /if \(!role\) return false|Boolean\(role && STUDIO_ROLE_PERMISSIONS/);
});

test("Studio role vocabulary is additive and preserves legacy membership values", () => {
  const migration = read("../../../supabase/migrations/20261215090000_bridge_studio_membership_roles.sql");
  for (const role of ["owner", "admin", "producer", "finance", "project_member", "read_only", "member", "dit"]) {
    assert.match(migration, new RegExp(`'${role}'`));
  }
  assert.match(migration, /drop constraint if exists bridge_organization_memberships_membership_role_check/);
  assert.match(migration, /add constraint bridge_organization_memberships_membership_role_check/);
});

test("Studio media RLS respects membership roles and removes stale owner bypass", () => {
  const migration = read("../../../supabase/migrations/20261215091000_bridge_studio_media_role_rls.sql");
  assert.match(migration, /membership\.status = 'active'/);
  assert.match(migration, /membership\.membership_role in \([\s\S]*'project_member'[\s\S]*'member'/);
  assert.match(migration, /membership\.membership_role = 'read_only'/);
  assert.match(migration, /profile\.account_type = 'studio'/);
  assert.match(migration, /t\.owner_account_type = 'independent_creator'[\s\S]*t\.owner_user_id = private\.bridge_current_user_id\(\)/);
  assert.doesNotMatch(migration, /t\.owner_user_id = private\.bridge_current_user_id\(\)\s*\n\s*or private\.bridge_is_internal/);
});

test("internal invitations cannot create privileged staff roles inside public SaaS onboarding", () => {
  const profiles = read("./profiles.ts");
  assert.match(profiles, /bridge_invites are for private internal staff only/);
  assert.match(profiles, /data\.accountType !== "independent_creator"/);
  assert.match(profiles, /Internal staff invites must use the internal staff workspace account type/);
  assert.match(profiles, /assertPermission\(actor, "users\.invite_internal"\)/);
});

test("Studio title revenue is gated by finance-capable membership rather than basic title read", () => {
  const workflow = read("./workflow.ts");
  assert.match(workflow, /canOperateOnTitle\(actor, title, "delivery\.read_finance", "finance\.read"\)/);
});

test("Studio invitations are organization-scoped, role-limited, email-bound and single-use", () => {
  const members = read("./studio-members.ts");
  assert.match(members, /actor\.membershipRole !== "owner" && actor\.membershipRole !== "admin"/);
  assert.match(members, /actor\.membershipRole === "admin" && data\.role === "admin"/);
  assert.match(members, /bridge_studio_invites/);
  assert.match(members, /createHash\("sha256"\)/);
  assert.match(members, /invite\.email\.trim\(\)\.toLowerCase\(\) !== actor\.email\.trim\(\)\.toLowerCase\(\)/);
  assert.match(members, /invite\.accepted_at \|\| invite\.revoked_at/);
  assert.match(members, /This account already belongs to another Studio organization/);
  assert.match(members, /status = 'active'/);
  assert.match(members, /createStudioMemberInvite/);
  assert.match(members, /acceptStudioMemberInvite/);
  const roster = members.slice(members.indexOf("export const listStudioMembers"), members.indexOf("function studioInviteToken"));
  assert.match(roster, /expires_at > now\(\)/);
  const accept = members.slice(
    members.indexOf("export const acceptStudioMemberInvite"),
    members.indexOf("export const listStudioOrganizationsForAdmin"),
  );
  assert.match(accept, /for update/);
  assert.match(accept, /new Date\(invite\.expires_at\) <= new Date\(\)/);
  assert.match(accept, /invite\.email\.trim\(\)\.toLowerCase\(\) !== actor\.email\.trim\(\)\.toLowerCase\(\)/);
  const newUserAccept = read("./profiles.ts").slice(
    read("./profiles.ts").indexOf("export const completeStudioInviteOnboarding"),
    read("./profiles.ts").indexOf("export const requestEmailVerification"),
  );
  assert.match(newUserAccept, /for update/);
  assert.match(newUserAccept, /invite\.email\.trim\(\)\.toLowerCase\(\) !== email/);
  assert.match(newUserAccept, /invite\.accepted_at \|\| invite\.revoked_at/);
});

test("Studio invite records are private and constrained to non-owner roles", () => {
  const migration = read("../../../supabase/migrations/20261215092000_bridge_studio_invitations.sql");
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /revoke all privileges on table public\.bridge_studio_invites from public, anon, authenticated/i);
  assert.match(migration, /token_hash text not null unique/);
  assert.match(migration, /membership_role text not null check/);
  assert.doesNotMatch(migration, /'owner'\s*,/);
});

test("new Studio invitees join the inviting organization without creating a separate Studio", () => {
  const profiles = read("./profiles.ts");
  const onboarding = profiles.slice(profiles.indexOf("export const completeStudioInviteOnboarding"), profiles.indexOf("export const requestEmailVerification"));
  assert.match(onboarding, /context\.emailConfirmedAt/);
  assert.match(onboarding, /bridge_studio_invites/);
  assert.match(onboarding, /invite\.email\.trim\(\)\.toLowerCase\(\) !== email/);
  assert.match(onboarding, /inviterMembership/);
  assert.match(onboarding, /insert into bridge_profiles/);
  assert.match(onboarding, /insert into bridge_organization_memberships/);
  assert.match(onboarding, /set accepted_at = now\(\)/);
  assert.doesNotMatch(onboarding, /insert into bridge_organizations/);
  const signup = read("../../routes/signup.tsx");
  const route = read("../../routes/onboarding.tsx");
  assert.match(signup, /studioInvite/);
  assert.match(signup, /localStorage\.setItem\("bridge-studio-invite"/);
  assert.match(signup, /url\.searchParams\.delete\("studioInvite"\)/);
  assert.match(signup, /window\.history\.replaceState/);
  assert.match(route, /completeStudioInviteOnboarding/);
  assert.match(route, /localStorage\.removeItem\("bridge-studio-invite"/);
});

test("Studio delivery job visibility requires active organization membership", () => {
  const delivery = read("./delivery-jobs.ts");
  assert.match(delivery, /t\.owner_account_type = 'studio'[\s\S]*?m\.status = 'active'/);
  assert.match(delivery, /t\.owner_account_type = 'independent_creator'[\s\S]*?j\.requested_by = \$\{actor\.userId\}/);
  assert.doesNotMatch(delivery, /where j\.requested_by = \$\{actor\.userId\}\s+or t\.owner_user_id = \$\{actor\.userId\}/);
});


test("DIT server operations require an active Studio DIT-capable membership", () => {
  const dit = read("./dit-agent.ts");
  const guard = dit.slice(dit.indexOf("async function requireDitOperator"), dit.indexOf("async function requireStudioTitle"));
  assert.match(guard, /actor\.accountType !== "studio" \|\| actor\.internalRole \|\| !actor\.organizationId/);
  assert.match(guard, /m?embership_role/);
  assert.match(guard, /status = 'active'/);
  assert.match(guard, /\["owner", "admin", "producer", "dit"\]/);
  assert.equal((dit.match(/requireDitOperator\(context\.userId\)/g) ?? []).length, 6);
});

test("public Studio workspace does not expose private internal Legal, QC, or publication desks", () => {
  const route = read("../../routes/studio.tsx");
  const shell = read("../../components/bridge/shell.tsx");
  assert.match(route, /<RequireBridge allow="studio">/);
  assert.match(route, /<StudioMemberDesk \/>/);
  assert.doesNotMatch(route, /Legal Reviewer|QC Reviewer|Loop Publication|Founder Centre|Super Admin/);
  assert.match(shell, /actor\.internalRole === "super_admin"/);
  assert.match(shell, /items\.unshift\(\{ to: "\/dashboard", label: "Founder Centre" \}\)/);
});

test("Super Admin does not inherit Legal or QC reviewer evidence permissions", () => {
  const rbac = read("./rbac.ts");
  const tests = read("./rbac.test.ts");
  assert.match(rbac, /super_admin:\s*\[[\s\S]*?"title\.approve"[\s\S]*?\]/);
  assert.doesNotMatch(rbac.slice(rbac.indexOf("super_admin:"), rbac.indexOf("\n};", rbac.indexOf("super_admin:"))), /"title\.rights_review"|"title\.qc_review"/);
  assert.match(tests, /Super Admin must not receive/);
});


test("Studio asset listing does not disclose private object keys to roles without download permission", () => {
  const assets = read("./assets.ts");
  assert.match(assets, /const canReadObjectKeys = hasPermission\(actor, "asset\.sign_download"\)/);
  assert.match(assets, /key: canReadObjectKeys && !buyer \? r\.s3_key : null/);
  assert.match(assets, /studioReadOnly[\s\S]*poster_vertical[\s\S]*thumbnail/);
  assert.match(assets, /\.filter\(\(r\) => !studioFinance\)/);
});


test("first Studio Owner can invite a colleague before any other member exists", () => {
  const desk = read("../../components/bridge/studio-member-desk.tsx");
  assert.match(desk, /const members = query\.data\.members/);
  assert.match(desk, /{canInvite \? \(/);
  assert.match(desk, /No active or suspended members yet\. Send the first invitation above\./);
  assert.doesNotMatch(desk, /if \(!members\.length\)\s*\{\s*return/);
});


test("Studio roster is restricted to the active organization and Studio account profiles", () => {
  const members = read("./studio-members.ts");
  assert.match(members, /m\.organization_id = \$\{actor\.organizationId\}::uuid/);
  assert.match(members, /p\.account_type = 'studio'/);
  assert.match(members, /m\.status in \('active', 'suspended'\)/);
  assert.match(members, /o\.status = 'active'/);
  assert.match(members, /managerRole !== "owner" && managerRole !== "admin"/);
});


test("Studio invitation creation rejects non-Studio accounts and existing active members", () => {
  const members = read("./studio-members.ts");
  assert.match(members, /recipient\.account_type !== "studio"/);
  assert.match(members, /recipient\?\.active_membership_organization_id === actor\.organizationId/);
  assert.match(members, /recipient\?\.organization_id && recipient\.organization_id !== actor\.organizationId/);
});


test("Legal Reviewer records findings only; Super Admin performs final legal approval", () => {
  const workflow = read("./workflow.ts");
  const licensing = read("./title-licensing.ts");
  const desk = read("../../components/bridge/workflow-desk.tsx");
  assert.match(workflow, /decision: z\.enum\(\["APPROVE", "REJECT", "FINDING"\]\)/);
  assert.match(workflow, /data\.decision === "FINDING"[\s\S]{0,100}title\.rights_review/);
  assert.match(workflow, /title\.legal_final_approve/);
  assert.match(workflow, /Independent Legal Reviewer findings are required before Super Admin final approval/);
  assert.match(workflow, /grantEvidence: grant\.evidence/);
  assert.match(workflow, /evidence @>.*grantEvidence: grant\.evidence/);
  const approval = licensing.slice(licensing.indexOf("export async function approveDigitalLicense"), licensing.indexOf("export const approveBridgeDigitalLicense"));
  assert.match(approval, /title\.legal_final_approve/);
  assert.match(approval, /IN_REVIEW/);
  assert.match(approval, /findingCaseId/);
  assert.doesNotMatch(approval, /title\.rights_review/);
  assert.match(desk, /"Record Legal findings"/);
  assert.match(desk, /decision: "FINDING"/);
  assert.match(desk, /"Super Admin final approve rights grant"/);
  assert.match(desk, /title\.legal_final_approve/);
});


test("legacy Admin Workstation endpoints cannot bypass independent Legal findings", () => {
  const admin = read("./admin-workstations.ts");
  const review = admin.slice(admin.indexOf("export const reviewAdminTitle"), admin.indexOf("const gateInput"));
  assert.match(admin, /canReadLegalReviewData\(actor\)/);
  assert.match(admin, /canReadQcReviewData\(actor\)/);
  assert.match(admin, /canReadLegal \? sql[\s\S]*from bridge_legal_cases/);
  assert.match(admin, /canReadQc \? sql[\s\S]*from bridge_qc_cases/);
  assert.match(admin, /decision: z\.enum\(\["ACCEPT", "PASS", "FAIL"\]\)/);
  assert.doesNotMatch(review, /title\.rights_review|bridge_legal_cases|LICENSING_READY/);
});


test("Admin Workstations exposes no Legal Reviewer approval or rejection controls", () => {
  const route = read("../../routes/admin/workstations.tsx");
  assert.match(route, /Legal Reviewer findings are recorded in the title workflow/);
  assert.match(route, /canAct=\{false\} actions=\{\[\]\}/);
  assert.doesNotMatch(route, /actions=\{\[\["APPROVE", "Approve → Licensing"\], \["REJECT", "Reject"\]\]\}/);
});


test("multilingual rights separates Studio drafting, Legal findings, and Super Admin approval", () => {
  const rights = read("./multilingual-rights.ts");
  const concepts = read("./story-concept-api.ts");
  assert.match(rights, /studio\.licensing\.manage/);
  assert.match(rights, /studio\.licensing\.read/);
  assert.match(rights, /data\.decision === "FINDING"[\s\S]*title\.rights_review/);
  assert.match(rights, /title\.legal_final_approve/);
  assert.match(rights, /languageRightSnapshot/);
  assert.match(rights, /reviewed_by <> \$\{right\.created_by\}/);
  assert.match(concepts, /story_concept\.curate/);
  assert.doesNotMatch(concepts, /requireCurationStaff[\s\S]{0,220}title\.rights_review/);
});

test("multilingual rights UI exposes draft and review actions only to matching roles", () => {
  const panel = read("../../components/bridge/multilingual-rights-panel.tsx");
  assert.match(panel, /studio\.licensing\.manage/);
  assert.match(panel, /Record findings/);
  assert.match(panel, /Final approve/);
  assert.match(panel, /canReview/);
  assert.match(panel, /canFinalApprove/);
});


test("Studio story-concept reads cannot bypass active organization membership through owner_user_id", () => {
  const concepts = read("./story-concept-api.ts");
  assert.match(concepts, /t\.owner_account_type = 'independent_creator'[\s\S]*actor\.accountType === "independent_creator" && !actor\.internalRole[\s\S]*t\.owner_user_id = \$\{actor\.userId\}/);
  assert.match(concepts, /actor\.accountType === "studio" && Boolean\(actor\.organizationId\)/);
  assert.match(concepts, /t\.owner_organization_id = \$\{actor\.organizationId \?\? null\}::uuid/);
  assert.match(concepts, /m\.user_id = \$\{actor\.userId\}[\s\S]*m\.status = 'active'/);
  assert.match(concepts, /owner_profile\.organization_id = \$\{actor\.organizationId \?\? null\}::uuid/);
  assert.doesNotMatch(concepts, /where t\.owner_user_id = \$\{actor\.userId\}\s+or/);
});


test("Studio license details require an active licensing-capable organization role", () => {
  const licensing = read("./title-licensing.ts");
  assert.match(licensing, /const canReadCreatorLicense = !actor\.internalRole/);
  assert.match(licensing, /const canReadStudioLicense = !actor\.internalRole/);
  assert.match(licensing, /hasPermission\(actor, "studio\.licensing\.read"\)/);
  assert.match(licensing, /title\.ownerOrganizationId === actor\.organizationId/);
  assert.match(licensing, /canReadCreatorLicense \|\| canReadStudioLicense \|\| canReadInternalLicense/);
  assert.match(licensing, /\(\$\{canReadCreatorLicense\} and l\.owner_user_id=\$\{actor\.userId\}\)/);
  assert.match(licensing, /or \$\{canReadStudioLicense\}/);
  assert.match(licensing, /canReadInternalLicense/);
  assert.doesNotMatch(licensing, /owner_user_id=\$\{actor\.userId\} or \$\{Boolean\(actor\.internalRole\)\}/);
});


test("Studio dashboard reads are organization-scoped and finance/licensing data is role-gated", () => {
  const dashboard = read("./studio-dashboard.ts");
  const route = read("../../routes/studio.tsx");
  const overview = read("../../components/bridge/studio-dashboard-overview.tsx");
  assert.match(dashboard, /actor\.accountType !== "studio" \|\| actor\.internalRole \|\| !actor\.organizationId/);
  assert.match(dashboard, /m\.organization_id = \$\{actor\.organizationId\}::uuid[\s\S]*m\.user_id = \$\{actor\.userId\}[\s\S]*m\.status = 'active'/);
  assert.match(dashboard, /t\.owner_organization_id = \$\{actor\.organizationId\}::uuid/);
  assert.match(dashboard, /const canReadLicensing = hasPermission\(actor, "studio\.licensing\.read"\)/);
  assert.match(dashboard, /const canReadFinance = hasPermission\(actor, "studio\.finance\.read"\)/);
  assert.match(dashboard, /const canReadProduction = hasPermission\(actor, "studio\.production\.read"\)/);
  assert.match(dashboard, /const canReadServices = hasPermission\(actor, "studio\.services\.read"\)/);
  assert.match(dashboard, /canReadProduction \? sql<ProjectRow>/);
  assert.match(dashboard, /canReadServices \? sql<ServiceRequestRow>/);
  assert.match(dashboard, /const finance = canReadFinance[\s\S]*?bridge_financial_ledger/);
  assert.match(dashboard, /const licensing = canReadLicensing[\s\S]*?bridge_title_licenses/);
  assert.match(dashboard, /recipient_user_id = \$\{actor\.userId\}/);
  assert.match(dashboard, /bridge_service_quotes/);
  assert.match(dashboard, /bridge_asset_versions/);
  assert.match(dashboard, /bridge_assets/);
  assert.match(dashboard, /bridge_delivery_jobs/);
  assert.match(dashboard, /loop_tvod_orders/);
  assert.match(dashboard, /loop_user_tvod_entitlements/);
  assert.match(dashboard, /loop_watch_progress/);
  assert.match(overview, /data\.finance\.performance/);
  assert.doesNotMatch(dashboard, /cost_basis_paise|target_margin_percent|fulfillment_note|minimum_price_paise/);
  assert.match(route, /<StudioDashboardOverview actor=\{actor\} \/>/);
  assert.doesNotMatch(route, /comingSoonModules|Coming soon/);
  assert.match(overview, /data\.permissions\.canReadFinance/);
  assert.match(overview, /data\.permissions\.canReadLicensing/);
  assert.match(overview, /data\.permissions\.canReadProduction/);
  assert.match(overview, /data\.permissions\.canReadServices/);
});


test("Studio service quotes can be accepted by an authorized active organization member", () => {
  const service = read("./service-revenue.ts");
  const accept = service.slice(service.indexOf("export const acceptServiceQuote"), service.indexOf("async function razorpayFetch"));
  assert.match(accept, /assertPermission\(actor, "service\.order_create"\)/);
  assert.match(accept, /canOperateOnTitle\(actor, title, "service\.order_create"\)/);
  assert.doesNotMatch(accept, /quote\.user_id !== actor\.userId/);
});


test("Studio title lists cannot inherit historical Creator ownership by matching user ID alone", () => {
  const titles = read("./titles.ts");
  assert.match(titles, /accountType === "independent_creator"[\s\S]*owner_account_type = 'independent_creator'[\s\S]*owner_user_id = \$\{userId\}/);
  assert.match(titles, /t\.owner_account_type = 'studio'[\s\S]*t\.owner_organization_id = \$\{organizationId\}/);
  assert.match(titles, /m\.user_id = \$\{userId\}[\s\S]*m\.status = 'active'/);
  assert.match(titles, /coalesce\(t\.owner_organization_id, owner_profile\.organization_id\)/);
  assert.doesNotMatch(titles, /where t\.owner_user_id = \$\{userId\}\s+or/);
});


test("Delivery job and trace reads preserve Creator/Studio account and organization boundaries", () => {
  const jobs = read("./delivery-jobs.ts");
  const traces = read("./delivery-traces.ts");
  assert.match(jobs, /actor\.accountType === "independent_creator" && !actor\.internalRole/);
  assert.match(jobs, /t\.owner_account_type = 'studio'[\s\S]*t\.owner_organization_id = \$\{actor\.organizationId \?\? null\}::uuid[\s\S]*owner_profile\.organization_id = \$\{actor\.organizationId \?\? null\}::uuid[\s\S]*m\.status = 'active'/);
  assert.match(traces, /const isCreatorOwner = !isInternal && actor\.accountType === "independent_creator"/);
  assert.match(traces, /const isStudioMember[\s\S]*actor\.accountType === "studio"/);
  assert.match(traces, /const canReadDestinations[\s\S]*studio\.licensing\.read/);
  assert.match(traces, /const destinationRows = canReadDestinations && rows\.length/);
  assert.match(traces, /m\.status = 'active'/);
});


test("Studio invitation revocation is restricted to active organization Owners/Admins", () => {
  const members = read("./studio-members.ts");
  const desk = read("../../components/bridge/studio-member-desk.tsx");
  const revoke = members.slice(
    members.indexOf("export const revokeStudioMemberInvite"),
    members.indexOf("export const acceptStudioMemberInvite"),
  );
  assert.match(revoke, /actor\.internalRole \|\| actor\.accountType !== "studio" \|\| !actor\.organizationId/);
  assert.match(revoke, /actor\.membershipRole !== "owner" && actor\.membershipRole !== "admin"/);
  assert.match(revoke, /organization_id = \$\{actor\.organizationId\}::uuid/);
  assert.match(revoke, /accepted_at is null[\s\S]*revoked_at is null/);
  assert.match(revoke, /studio\.member_invitation_revoked/);
  assert.match(desk, /revokeStudioMemberInvite/);
  assert.match(desk, /Pending invitations/);
  assert.match(desk, /revokeMutation\.mutate\(invite\.id\)/);
});


test("expired Studio invitations are retired atomically before a replacement is created", () => {
  const members = read("./studio-members.ts");
  const studioCreate = members.slice(
    members.indexOf("export const createStudioMemberInvite"),
    members.indexOf("export const revokeStudioMemberInvite"),
  );
  const adminCreate = members.slice(
    members.indexOf("export const createStudioOrganizationInvite"),
  );
  for (const create of [studioCreate, adminCreate]) {
    assert.match(create, /sql\.transaction\(async \(tx\)/);
    assert.match(create, /pg_advisory_xact_lock\(hashtextextended/);
    assert.match(create, /update bridge_studio_invites[\s\S]*accepted_at is null[\s\S]*revoked_at is null[\s\S]*expires_at <= now\(\)/);
    assert.match(create, /insert into bridge_studio_invites/);
  }
});


test("new and existing Studio invitation acceptance re-check expiry at token consumption", () => {
  const profiles = read("./profiles.ts");
  const members = read("./studio-members.ts");
  for (const source of [profiles, members]) {
    assert.match(source, /expires_at > now\(\)/);
    assert.match(source, /returning id::text as id/);
    assert.match(source, /if \(!consumedInvite\[0\]\)/);
    assert.match(source, /Studio invitation expired or was already used/);
  }
});
