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

const OWNER_ACTION_TEXT = /proposed|action needed|action required|upload|missing document|provide (?:the )?(?:document|agreement)|sign(?: the)? agreement|review and sign|accept (?:the )?(?:agreement|licen[cs]e)|chain[- ]of[- ]title|agreement ready to sign/i;
const NON_LICENCE_ASSET_REQUEST = /trailer|poster|artwork|thumbnail|key art|asset replacement|replace (?:the )?(?:poster|trailer|artwork)/i;

export type OwnerAgreementNextStep = {
  kind: "SIGN" | "BRIDGE_LEGAL" | "CHAIN_OF_TITLE" | "BRIDGE_NEXT" | "NONE";
  ownerActionRequired: boolean;
  workspaceLabel: string;
  nextActorLabel: string;
  message: string;
  ctaLabel: string;
};

export function getOwnerAgreementNextStep(
  status: string,
  chainOfTitleOwnerActionRequired = false,
): OwnerAgreementNextStep {
  if (status === "PENDING_OWNER_ACCEPTANCE") return {
    kind: "SIGN", ownerActionRequired: true,
    workspaceLabel: "Waiting for your review", nextActorLabel: "Owner",
    message: "Review the agreement and sign it if authorised to bind the rights owner.",
    ctaLabel: "Review & sign",
  };
  if (status === "OWNER_ACCEPTED" && chainOfTitleOwnerActionRequired) return {
    kind: "CHAIN_OF_TITLE", ownerActionRequired: true,
    workspaceLabel: "Accepted · Signed by owner", nextActorLabel: "Owner — chain-of-title document",
    message: "Your agreement is signed. Bridge still needs a verified chain-of-title document. Please provide it to Bridge Legal through the private document handoff. Once it is recorded, Bridge Legal will continue its review.",
    ctaLabel: "View request",
  };
  if (status === "OWNER_ACCEPTED") return {
    kind: "BRIDGE_LEGAL", ownerActionRequired: false,
    workspaceLabel: "Accepted · Signed by owner", nextActorLabel: "Bridge Legal",
    message: "You signed. Nothing to do — Bridge Legal approval is pending.",
    ctaLabel: "View updates",
  };
  if (["APPROVED", "AUTHORIZED"].includes(status)) return {
    kind: "BRIDGE_NEXT", ownerActionRequired: false,
    workspaceLabel: "Approved by Bridge", nextActorLabel: "Bridge",
    message: "Bridge approval is complete. Bridge will notify you when another owner action is required.",
    ctaLabel: "View updates",
  };
  return {
    kind: "NONE", ownerActionRequired: false,
    workspaceLabel: "With Bridge for review", nextActorLabel: "Bridge",
    message: "Bridge will notify you when an action is required.",
    ctaLabel: "View updates",
  };
}

/**
 * Include-in-plan was removed on 2026-12-26: a Loop subscription unlocks
 * trailers only and every film rents separately (₹99/48h TVOD). Stored
 * inbox rows created before that change still claim a film is "included
 * with Crayons Loop plan (SVOD)", which is now false and confuses owners
 * on the Studio dashboard. Hide those rows at display time only — the
 * stored notification/audit record is never deleted or mutated. A row
 * that correctly says a film is NOT included stays visible.
 */
export function isStaleIncludedWithPlanNotification(row: {
  title: string;
  message: string;
}): boolean {
  const text = `${row.title} ${row.message}`;
  if (/not included|no longer included|removed from (?:the )?(?:subscription )?plan/i.test(text)) {
    return false;
  }
  return (
    /included with (?:the )?crayons loop (?:subscription )?plans?\b/i.test(text) ||
    /included with (?:the )?(?:subscription )?plans? \(svod\)/i.test(text) ||
    /now included with [^.]*subscription/i.test(text)
  );
}

function isOwnerAction(notification: OwnerInboxNotification): boolean {
  const text = `${notification.title} ${notification.message}`;
  if (NON_LICENCE_ASSET_REQUEST.test(text)) return false;
  const workflowContext =
    /licen[cs]e|agreement|rights|chain[- ]of[- ]title|ownership/i.test(text) ||
    /licen|legal|rights|document/i.test(notification.category);
  return workflowContext && OWNER_ACTION_TEXT.test(text);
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
    if (isStaleIncludedWithPlanNotification(row)) return false;
    if (row.source_type !== "bridge_title" || !row.source_id) return true;
    const workflow = byTitle.get(row.source_id);
    if (!workflow) return true;

    if (workflow.licenseStatus === "PENDING_OWNER_ACCEPTANCE") {
      // Signing is the sole agreement next step. Older upload/document
      // reminders must not compete with the current agreement request.
      const text = row.title + " " + row.message;
      return !isOwnerAction(row) || (/agreement ready to sign|review and sign|accept [&] sign|accept and sign/i.test(text) && !/upload|chain[- ]of[- ]title|missing document/i.test(text));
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
    const nextStep = getOwnerAgreementNextStep(
      workflow.licenseStatus,
      workflow.chainOfTitleOwnerActionRequired,
    );
    if (!nextStep.ownerActionRequired) continue;
    const isSignStep = nextStep.kind === "SIGN";
    const id = isSignStep
      ? `owner-agreement-sign:${workflow.titleId}`
      : `owner-chain-of-title:${workflow.titleId}`;
    if (existingIds.has(id)) continue;
    const hasEquivalent = visible.some((row) =>
      row.source_type === "bridge_title" &&
      row.source_id === workflow.titleId &&
      (isSignStep
        ? /agreement ready to sign|review and sign|accept [&] sign|accept and sign/i.test(row.title + " " + row.message)
        : isOwnerAction(row) && /chain[- ]of[- ]title|ownership document/i.test(row.title + " " + row.message)),
    );
    if (hasEquivalent) continue;
    visible.push({
      id,
      category: isSignStep ? "LICENSING" : "LEGAL DOCUMENT",
      title: isSignStep
        ? `Agreement ready to sign: ${workflow.titleName}`
        : `Chain-of-title document needed: ${workflow.titleName}`,
      message: nextStep.message,
      target_path: `/title/${workflow.titleId}?stage=Business`,
      read_at: null,
      created_at: new Date().toISOString(),
      source_type: "bridge_title",
      source_id: workflow.titleId,
      markable: false,
      actionNeeded: true,
      ctaLabel: nextStep.ctaLabel,
    });
  }
  return visible;
}
