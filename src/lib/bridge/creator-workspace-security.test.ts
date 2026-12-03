import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("dual-role Creator gate is explicit and does not admit other internal roles", () => {
  const gate = read("../../components/bridge/gate.tsx");
  assert.match(gate, /profile\.accountType === "independent_creator"/);
  assert.match(gate, /!profile\.internalRole \|\| profile\.internalRole === "super_admin"/);
});

test("Creator title list and direct detail endpoints are owner-scoped, not catalog-scoped", () => {
  const titles = read("./titles.ts");
  assert.match(titles, /export const listCreatorOwnedTitles[\s\S]*?actor\.accountType !== "independent_creator"/);
  assert.match(titles, /listOwned\(sql, actor\.userId, null\)/);
  assert.match(titles, /export const getCreatorOwnedTitle[\s\S]*?t\.owner_user_id = \$\{actor\.userId\}[\s\S]*?t\.owner_account_type = 'independent_creator'/);
  const creatorSection = read("../../routes/creator.$section.tsx");
  const creatorHome = read("../../routes/creator.tsx");
  const titleRoute = read("../../routes/title.$id.tsx");
  assert.match(creatorSection, /listCreatorOwnedTitles/);
  assert.match(creatorHome, /listCreatorOwnedTitles/);
  assert.match(titleRoute, /creatorView \? getCreatorOwnedTitle/);
  assert.match(titleRoute, /if \(creatorView\) return \(/);
  assert.match(titleRoute, /enabled: !buyerView/);
});

test("Creator and Studio workspace navigation has an explicit workspace context", () => {
  const shell = read("../../components/bridge/shell.tsx");
  const creator = read("../../routes/creator.tsx");
  const studio = read("../../routes/studio.tsx");
  assert.match(shell, /workspace === "creator"/);
  assert.match(creator, /workspace="creator"/);
  assert.match(studio, /workspace="studio"/);
});

test("Buyer catalogue endpoint rejects staff profiles and only returns buyer-visible titles", () => {
  const titles = read("./titles.ts");
  const buyer = read("../../routes/buyer.tsx");
  assert.match(titles, /export const listBuyerVisibleTitles[\s\S]*?actor\.accountType !== "buyer" \|\| actor\.internalRole/);
  assert.match(titles, /public\.bridge_title_buyer_visibility\(t\.id\)/);
  assert.match(buyer, /listBuyerVisibleTitles/);
});

test("Investor portfolio query is tied to the authenticated investor identity", () => {
  const investor = read("./investor.ts");
  assert.match(investor, /actor\.internalRole \|\| actor\.accountType !== "investor"/);
  assert.match(investor, /where i\.investor_user_id = \$\{actor\.userId\}/);
});

test("Studio DIT final sign-off is separated from Studio membership", () => {
  const dit = read("./dit-agent.ts");
  const signoff = dit.slice(dit.indexOf("export const signOffDitIngestSession"));
  assert.match(dit, /async function requireCrayonsDitOperations/);
  assert.match(dit, /allowedUsers\.includes\(actor\.userId\)/);
  assert.match(signoff, /requireCrayonsDitOperations\(context\.userId\)/);
  assert.doesNotMatch(signoff, /requireDitOperator\(context\.userId\)/);
  const desk = read("../../components/bridge/dit-agent-desk.tsx");
  assert.match(desk, /Final ingest sign-off is reserved for separately authorized Crayons DIT Operations/);
  assert.match(desk, /Studio members cannot perform this approval/);
});

test("Studio DIT upload controls fail closed until server membership is verified", () => {
  const desk = read("../../components/bridge/dit-agent-desk.tsx");
  assert.match(desk, /if \(workspace\.isPending\)[\s\S]*?ingest controls remain unavailable/);
  assert.match(desk, /if \(workspace\.isError\)[\s\S]*?Upload, ingest and sign-off controls are hidden/);
});

test("Studio Titles and DIT APIs expose only explicitly production-classified finished films", () => {
  const titles = read("./titles.ts");
  const dit = read("./dit-agent.ts");
  assert.match(titles, /record_classification = 'PRODUCTION'/);
  assert.match(titles, /submissionType[^\n]*finished_film/);
  assert.match(dit, /record_classification = 'PRODUCTION'/);
  assert.match(dit, /async function requireStudioTitle[\s\S]*?record_classification = 'PRODUCTION'/);
  assert.match(dit, /export const getDitWorkspace[\s\S]*?record_classification = 'PRODUCTION'/);
});

test("Creator metadata mutations and asset reads are strictly owner-scoped", () => {
  const workspace = read("./creator-workspace.ts");
  assert.match(workspace, /actor\.accountType !== "independent_creator"/);
  assert.match(workspace, /owner_user_id=\$\{actor\.userId\}/);
  assert.match(workspace, /owner_account_type='independent_creator'/);
  assert.match(workspace, /Title metadata is locked after preparation/);
  assert.match(workspace, /creator\.title_metadata\.update/);
  assert.match(workspace, /select id,kind,content_type,byte_size,created_at/);
  assert.match(workspace, /requestCreatorAssetDownload/);
  assert.match(workspace, /actorIsInternal: false/);
  const route = read("../../routes/title.$id.tsx");
  assert.match(route, /updateCreatorOwnedTitle/);
  assert.match(route, /creatorOwned onAssetsChanged/);
  assert.match(route, /!actor\.internalRole/);
});

test("Studio member mutations are organization-scoped and cannot grant owner/admin", () => {
  const members = read("./studio-members.ts");
  assert.match(members, /export const updateStudioMemberAccess/);
  assert.match(members, /actor\.accountType !== "studio"/);
  assert.match(members, /organization_id=\$\{actor\.organizationId\}/);
  assert.match(members, /\["owner", "admin"\]/);
  assert.match(members, /z\.enum\(\["producer", "dit"\]\)/);
  assert.match(members, /z\.enum\(\["active", "suspended"\]\)/);
  assert.match(members, /studio\.member_access\.update/);
  const desk = read("../../components/bridge/studio-member-desk.tsx");
  assert.match(desk, /updateStudioMemberAccess/);
  assert.match(desk, /Protected role/);
});

test("Creator rights submissions stay drafts until verified legal documents exist", () => {
  const workspace = read("./creator-workspace.ts");
  assert.match(workspace, /export const submitCreatorRightsPackage/);
  assert.match(workspace, /owner_user_id=\$\{actor\.userId\}/);
  assert.match(workspace, /status:'DRAFT'/);
  assert.match(workspace, /creator\.rights_package\.submit/);
  assert.match(workspace, /export const listCreatorRightsPackages/);
  const workflow = read("./workflow.ts");
  assert.match(workflow, /OWNER_SUBMITTED_REFERENCE/);
  assert.match(workflow, /VERIFIED_RIGHTS_DOCUMENT/);
  assert.match(workflow, /Verified ownership and executed agreement evidence must be attached before Legal approval/);
  const desk = read("../../components/bridge/creator-rights-desk.tsx");
  assert.match(desk, /submitCreatorRightsPackage/);
  assert.match(desk, /These are document references, not file uploads/);
});
