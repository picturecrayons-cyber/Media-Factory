export type OwnerInboxNotification = {
  id: string;
  category: string;
  title: string;
  message: string;
  target_path: string;
  read_at: string | null;
  created_at: string;
  source_type?: string | null;
  source_id?: string | null;
  markable: boolean;
  actionNeeded: boolean;
  ctaLabel: string;
};

export type OwnerTitleWorkflow = {
  titleId: string;
  titleName: string;
  licenseStatus: string;
  chainOfTitleOwnerActionRequired: boolean;
};

const OWNER_ACTION_TEXT = /action needed|action required|upload|missing document|provide (?:the )?(?:document|agreement)|sign(?: the)? agreement|review and sign|accept (?:the )?(?:agreement|licen[cs]e)|chain[- ]of[- ]title/i;
const CHAIN_OF_TITLE_TEXT = /chain[- ]of[- ]title|ownership document/i;

function isOwnerAction(notification: OwnerInboxNotification): boolean {
  return OWNER_ACTION_TEXT.test(`${notification.title} ${notification.message}`);
}

/**
 * Reconcile stored owner inbox rows against the title's current authoritative
 * licence state. This is display-only: no notification or audit row is deleted
 * or mutated. A live chain-of-title task is derived only when the canonical
 * OWNER_ACCEPTED licence is blocked by a genuinely missing/rejected document.
 */
export function reconcileOwnerNotifications(
  rows: OwnerInboxNotification[],
  workflows: OwnerTitleWorkflow[],
): OwnerInboxNotification[] {
  const byTitle = new Map(workflows.map((workflow) => [workflow.titleId, workflow]));
  const visible = rows.filter((row) => {
    if (row.source_type !== "bridge_title" || !row.source_id) return true;
    const workflow = byTitle.get(row.source_id);
    if (!workflow) return true;

    if (workflow.licenseStatus === "PENDING_OWNER_ACCEPTANCE") {
      // Signing is the sole agreement next step. Older upload/document
      // reminders must not compete with the current agreement request.
      const text = row.title + " " + row.message;\n      return !isOwnerAction(row) || (/sign|accept|agreement ready/i.test(text) && !/upload|chain[- ]of[- ]title|missing document/i.test(text));
    }

    if (["OWNER_ACCEPTED", "APPROVED", "AUTHORIZED"].includes(workflow.licenseStatus)) {
      // Once signed, old sign/upload/action-needed rows are stale. If a
      // chain-of-title document is truly missing/rejected, add one precise
      // live task below instead of replaying an outdated generic reminder.
      return !isOwnerAction(row);
    }

    return true;
  });

  const existingIds = new Set(visible.map((row) => row.id));
  for (const workflow of workflows) {
    if (
      workflow.licenseStatus !== "OWNER_ACCEPTED" ||
      !workflow.chainOfTitleOwnerActionRequired
    ) continue;
    const id = `owner-chain-of-title:${workflow.titleId}`;
    if (existingIds.has(id)) continue;
    visible.push({
      id,
      category: "LEGAL DOCUMENT",
      title: `Chain-of-title document needed: ${workflow.titleName}`,
      message: "Your agreement is signed. Please upload or replace the chain-of-title document requested by Bridge. Once received, Bridge Legal will continue its review.",
      target_path: `/title/${workflow.titleId}?stage=Business`,
      read_at: null,
      created_at: new Date().toISOString(),
      source_type: "bridge_title",
      source_id: workflow.titleId,
      markable: false,
      actionNeeded: true,
      ctaLabel: "Upload document",
    });
  }
  return visible;
}
