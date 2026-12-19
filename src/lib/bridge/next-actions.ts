/**
 * Super Admin "Do next" queue — pure builder.
 *
 * Turns existing operational data into one prioritised, plain-language
 * action list so the Super Admin always knows what to do next and where.
 * No fake items: every entry comes from a real record passed in.
 * Order = money / blocking impact first.
 */
import { isObviousTestTitle } from "./test-title.ts";
import type { ActorKind, FlowStage } from "./ia-clarity.ts";

export type NextAction = {
  /** Who must act next. */
  actor: ActorKind;
  /** Sent → waiting → returned, so nothing looks lost between desks. */
  flow: FlowStage;
  id: string;
  /** 1 = do first. */
  priority: number;
  what: string;
  why: string;
  buttonLabel: string;
  href: string;
};

export type NextActionsInput = {
  publishRequests: { titleId: string; titleName: string }[];
  /** Production titles with Loop readiness blockers (plain strings). */
  titles: {
    id: string;
    name: string;
    status: string;
    ready: boolean;
    published: boolean;
    blockers: string[];
  }[];
  storyPending: { id: string; titleName: string; paid: boolean }[];
  storyPaymentsAwaitingSubmission: number;
  newEnquiries: { id: string; category: string; contactName: string }[];
  organisationQueueCount: number;
  organisationEnabled: boolean;
  storyMigrationApplied: boolean | null;
};

const RIGHTS_BLOCKER_HINTS: [RegExp, string][] = [
  [/rights grant/i, "Open the Business tab: send the licence agreement to the owner, then approve it legally once signed."],
  [/legal approval/i, "Open the Business tab and record legal approval for the signed agreement."],
  [/QC approval/i, "Open the Prepare tab and pass QC for the current master and poster."],
  [/OTT preparation/i, "Open the Distribution tab and certify OTT preparation."],
  [/packaging/i, "Open the Distribution tab and certify consumer packaging."],
  [/curation/i, "Open the Distribution tab and approve editorial curation."],
  [/delivery/i, "Open the Distribution tab and certify final delivery."],
  [/master/i, "Open the Prepare tab and upload the master film."],
  [/poster|artwork/i, "Open the Prepare tab and upload the poster."],
  [/window/i, "Open the Distribution tab and set the Loop release window."],
];

export function plainBlockerStep(blocker: string): string {
  for (const [pattern, step] of RIGHTS_BLOCKER_HINTS) {
    if (pattern.test(blocker)) return step;
  }
  return "Open the title and clear the first pending item in its checklist.";
}

export function buildNextActions(input: NextActionsInput): NextAction[] {
  const actions: NextAction[] = [];
  const titleById = new Map(input.titles.map((t) => [t.id, t]));

  // 1. Owner publish requests — a person is waiting on your decision.
  for (const req of input.publishRequests) {
    const title = titleById.get(req.titleId);
    const blocked = title && !title.ready && !title.published;
    actions.push({
      id: `publish-request-${req.titleId}`,
      priority: 1, actor: "super_admin", flow: "returned",
      what: `Decide publish request: ${req.titleName}`,
      why: blocked
        ? `Owner asked to publish on Loop, but it is blocked: ${title.blockers[0] ?? "gates pending"}. ${plainBlockerStep(title.blockers[0] ?? "")}`
        : "Owner asked to publish on Loop. Review the gates and publish or reject with a reason.",
      buttonLabel: "Open title",
      href: `/title/${req.titleId}`,
    });
  }

  // 2. Paid story submissions waiting for review — money already collected.
  for (const story of input.storyPending.filter((st) => !isObviousTestTitle(st.titleName))) {
    actions.push({
      id: `story-${story.id}`,
      priority: story.paid ? 2 : 5, actor: "super_admin", flow: "returned",
      what: `Review story: ${story.titleName}`,
      why: story.paid
        ? "Creator paid ₹999 and is waiting. Review it, then shortlist and map to buyers or reject with a reason."
        : "Story submission waiting for review. Shortlist and map to buyers or reject with a reason.",
      buttonLabel: "Review stories",
      href: "/admin/workstations?tab=Concepts",
    });
  }
  if (input.storyPaymentsAwaitingSubmission > 0) {
    actions.push({
      id: "story-payments-awaiting",
      priority: 6, actor: "owner", flow: "waiting",
      what: `${input.storyPaymentsAwaitingSubmission} paid story credit(s) not submitted yet`,
      why: "Creators paid but have not submitted. No action needed unless they ask for help.",
      buttonLabel: "See payments",
      href: "/admin/workstations?tab=Concepts",
    });
  }

  // 3. Films blocked from Loop — one clear next step per film.
  for (const title of input.titles) {
    if (title.published || title.ready || title.blockers.length === 0) {
      if (!title.published) {
        actions.push({
          id: `publish-ready-${title.id}`,
          priority: 1, actor: "super_admin", flow: "returned",
          what: `Publish ${title.name} to Loop`,
          why: "All gates pass. Publishing starts rent income.",
          buttonLabel: "Open title",
          href: `/title/${title.id}`,
        });
      }
      continue;
    }
    if (input.publishRequests.some((r) => r.titleId === title.id)) continue;
    const first = title.blockers[0];
    if (!first) continue;
    actions.push({
      id: `title-blocked-${title.id}`,
      priority: 3, actor: "super_admin", flow: "not_sent",
      what: `Unblock ${title.name}`,
      why: `${first}. ${plainBlockerStep(first)}`,
      buttonLabel: "Open title",
      href: `/title/${title.id}`,
    });
  }

  // 4. New business enquiries — buyers/investors/services leads.
  for (const enquiry of input.newEnquiries.slice(0, 5)) {
    actions.push({
      id: `enquiry-${enquiry.id}`,
      priority: 4, actor: "super_admin", flow: "returned",
      what: `Reply to ${enquiry.category.toLowerCase()} enquiry from ${enquiry.contactName}`,
      why: "New lead waiting. Reply, qualify, or close it.",
      buttonLabel: "Open enquiries",
      href: "/admin/enquiries",
    });
  }
  if (input.newEnquiries.length > 5) {
    actions.push({
      id: "enquiries-more",
      priority: 4, actor: "super_admin", flow: "returned",
      what: `${input.newEnquiries.length - 5} more new enquiries`,
      why: "New leads waiting for a reply.",
      buttonLabel: "Open enquiries",
      href: "/admin/enquiries",
    });
  }

  // 5. Organisation verification — blocks invoices/payouts for users.
  if (input.organisationEnabled && input.organisationQueueCount > 0) {
    actions.push({
      id: "org-verification",
      priority: 5, actor: "super_admin", flow: "returned",
      what: `Verify ${input.organisationQueueCount} organisation document(s)`,
      why: "Users cannot get invoices or payouts until their organisation is verified.",
      buttonLabel: "Open Users desk",
      href: "/admin/users",
    });
  }

  // 6. Database update pending — features stay off until applied.
  if (input.storyMigrationApplied === false) {
    actions.push({
      id: "story-migration",
      priority: 2, actor: "super_admin", flow: "not_sent",
      what: "Apply the Story credits database update",
      why: "Paid story submissions stay off until this is applied.",
      buttonLabel: "Open Database desk",
      href: "/admin/database",
    });
  }

  return actions.sort((a, b) => a.priority - b.priority);
}
