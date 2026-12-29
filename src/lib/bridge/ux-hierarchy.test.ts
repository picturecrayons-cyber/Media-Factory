import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("first-click hierarchy: one primary, ghost secondaries, numbered steps", () => {
  const ia = read("../../components/bridge/ia-clarity.tsx");
  assert.ok(ia.includes("ONE filled primary command"));
  assert.ok(ia.includes("1 · Do this next"));

  const selling = read("../../components/bridge/dashboard-selling.tsx");
  assert.ok(!selling.includes("bg-accent px-5"), "choice cards must not be filled primaries");
  assert.ok(selling.includes("2 · Choose one"));

  const queue = read("../../components/bridge/next-actions.tsx");
  assert.ok(queue.includes("index === 0 ? hierarchy.primary : hierarchy.secondary"));

  const submit = read("../../routes/submit-film.tsx");
  for (const step of ["Step 1", "Step 2", "Step 3"]) assert.ok(submit.includes(step), step);
});

test("title workspace: next step matches the primary, plain Agreement only", () => {
  const title = read("../../routes/title.$id.tsx");
  assert.ok(!title.includes("Open Business"), "owners never see Open Business");
  assert.ok(!title.includes("Agreement check cheyyuka"));
  assert.ok(title.includes('"1 · Upload"'));
  assert.ok(title.includes('"2 · Agreement"'));
  assert.ok(title.includes('"3 · Status"'));
  assert.ok(title.includes("First click: the dark button"));
  assert.ok(title.includes('!legalReady ? "Agreement"'));
});

test("film status lives on the dashboard landing, not in pages", () => {
  const card = read("../../components/bridge/film-status-card.tsx");
  assert.ok(card.includes("Your film status"));
  assert.ok(card.includes("Your turn"));
  assert.ok(!card.includes("RIGHTS_REVIEW") || card.includes("With Bridge for review"));
  for (const route of ["../../routes/creator.tsx", "../../routes/studio.tsx"]) {
    assert.ok(read(route).includes("<FilmStatusCards actor={actor} />"), route);
  }
});

test("studio dashboard cleanup: test titles hidden, agreement action first", () => {
  const card = read("../../components/bridge/film-status-card.tsx");
  assert.ok(card.includes("isObviousTestTitle"), "test titles hidden from landing");
  assert.ok(card.includes("hiddenTestCount"), "hidden count is honest, nothing silently lost");
  assert.ok(card.includes("Check agreement"), "agreement is the primary click");
  assert.ok(!card.includes("Check & sign agreement"), "never promise signing when it may already be signed");
  const studio = read("../../routes/studio.tsx");
  assert.ok(
    studio.indexOf("<NotificationsPanel") < studio.indexOf("<FilmStatusCards"),
    "action notifications above the film list",
  );
});

test("film status separations: draft, submitted, under review, licensed", () => {
  const card = read("../../components/bridge/film-status-card.tsx");
  for (const heading of ["Drafts", "Submitted", "Under review by Bridge", "Ready & licensed"]) {
    assert.ok(card.includes(heading), heading);
  }
  assert.ok(card.includes("Films by stage"), "stage counts summary at top");
  assert.ok(card.includes("stageOf"), "every film lands in exactly one stage section");
  assert.ok(card.includes("groupTitles"), "sections render only their own films");
});

test("next movement banner: whose turn is clear on title, agreement, dashboards", () => {
  const ia = read("../../components/bridge/ia-clarity.tsx");
  for (const label of ["Your turn", "Bridge's turn", "Owner's turn", "Super Admin's turn", "Next movement"]) {
    assert.ok(ia.includes(label), label);
  }
  const title = read("../../routes/title.$id.tsx");
  assert.ok(title.includes("<NextMovementBanner {...movement} />"));
  assert.ok(title.includes('agreementStatus === "SENT"'), "sent agreement = owner turn");
  assert.ok(title.includes("waiting for owner signature"));
  assert.ok(title.includes("licenceProposed"), "pending proposal = owner turn");
  const agreement = read("../../components/bridge/agreement-desk.tsx");
  assert.ok(agreement.includes("NextMovementBanner"));
  assert.ok(agreement.includes("Owner signs the agreement"));
  const card = read("../../components/bridge/film-status-card.tsx");
  assert.ok(card.includes("NextMovementBanner"));
});

test("dashboard title caches are isolated by authenticated account", () => {
  const film = read("../../components/bridge/film-status-card.tsx");
  assert.ok(film.includes('["bridge-titles", actor.userId, actor.organizationId ?? null]'));
  assert.ok(film.includes('["own-channel-status", actor.userId, actor.organizationId ?? null]'));
  const internal = read("../../routes/internal.tsx");
  assert.ok(internal.includes('["bridge-titles", userId]'));
  assert.ok(internal.includes('["bridge-audit", userId]'));
  const deliveries = read("../../routes/deliveries.tsx");
  assert.ok(deliveries.includes('["bridge-titles", actor.userId]'));
  assert.ok(deliveries.includes('["bridge-delivery-jobs", actor.userId]'));

  const mapped = read("../../components/bridge/invitations-desk.tsx");
  assert.ok(mapped.includes('["my-mapped-titles", actor.userId]'));
  const privateListings = read("../../components/bridge/private-listings.tsx");
  assert.ok(privateListings.includes('["private-listings", channel, actor.userId]'));
  const concepts = read("../../components/bridge/original-concepts.tsx");
  assert.ok(concepts.includes('["mapped-concepts", actor.userId]'));
  const titleDesk = read("../../components/bridge/title-desk.tsx");
  assert.ok(titleDesk.includes('["bridge-titles", actor.userId, actor.organizationId ?? null]'));
  const channel = read("../../components/bridge/my-channel-status.tsx");
  assert.ok(channel.includes('["own-channel-status", actor.userId, actor.organizationId ?? null]'));
  const story = read("../../components/bridge/my-story-concepts.tsx");
  assert.ok(story.includes('["my-story-concepts", actor.userId]'));
});
 
test("creator notifications: no duplicate or misleading all-caught-up status", () => {
  const panel = read("../../components/bridge/notifications-panel.tsx");
  assert.ok(panel.includes("No new updates. Your next action is shown above."));
  assert.ok(panel.includes("No new notifications right now."));
  assert.ok(panel.includes("visible.length === 0"), "empty state follows visible notifications");
  assert.ok(!panel.includes("All caught up"), "avoid duplicate/conflicting status labels");
});
