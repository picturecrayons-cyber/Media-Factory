/** IA clarity: who acts next, and where a film is in the sent→returned flow. */
export type ActorKind = "super_admin" | "owner" | "user" | "system";
export type FlowStage = "not_sent" | "sent" | "waiting" | "returned" | "done";

export const ACTOR_LABEL: Record<ActorKind, string> = {
  super_admin: "You · Super Admin",
  owner: "Owner waiting",
  user: "You",
  system: "System · automatic",
};
export const FLOW_LABEL: Record<FlowStage, string> = {
  not_sent: "Not sent yet",
  sent: "Sent →",
  waiting: "Waiting for return",
  returned: "← Returned to you",
  done: "Done",
};

export type FilmStep = { key: string; label: string; actor: ActorKind; state: "done" | "current" | "pending" | "rejected"; at: string | null };

/** Proposal sent → Owner signs → Legal approve → Publish, from real licence status. */
export function filmFlowSteps(input: {
  licenceStatus: string | null;
  licenceUpdatedAt?: string | null;
  published: boolean;
  ready: boolean;
}): FilmStep[] {
  const s = (input.licenceStatus ?? "").toUpperCase();
  const sent = Boolean(s);
  const rejected = ["REJECTED", "DECLINED", "CHANGES_REQUESTED"].includes(s);
  const signed = ["OWNER_ACCEPTED", "ACCEPTED", "SIGNED", "VALID", "APPROVED", "ACTIVE"].includes(s);
  const valid = ["VALID", "APPROVED", "ACTIVE"].includes(s) || input.ready || input.published;
  const at = input.licenceUpdatedAt ?? null;
  const mk = (key: string, label: string, actor: ActorKind, done: boolean, current: boolean): FilmStep => ({
    key, label, actor, state: done ? "done" : current ? "current" : "pending", at: done || current ? at : null,
  });
  const steps = [
    mk("proposal", "Proposal sent", "super_admin", sent, !sent),
    rejected
      ? { key: "sign", label: "Owner requested changes", actor: "super_admin" as ActorKind, state: "rejected" as const, at }
      : mk("sign", "Owner signs", "owner", signed, sent && !signed),
    mk("legal", "Legal approve", "super_admin", valid, signed && !valid),
    mk("publish", "Publish to Loop", "super_admin", input.published, valid && !input.published),
  ];
  return steps;
}

export function filmWaitingOn(steps: FilmStep[]): ActorKind {
  return steps.find((s) => s.state === "current" || s.state === "rejected")?.actor ?? "system";
}

/**
 * One plain outcome language on every dashboard (Abijith, 2026-12-20):
 * finished work reads Completed / Accepted, refused work reads Rejected,
 * everything else is Pending with a named next owner. Raw internal
 * status codes never stand alone on screen.
 */
export type StatusOutcome = "completed" | "accepted" | "rejected" | "pending" | "waiting";

export const OUTCOME_LABEL: Record<StatusOutcome, string> = {
  completed: "✓ Completed",
  accepted: "✓ Accepted",
  rejected: "✕ Rejected",
  pending: "○ Pending",
  waiting: "⏳ Waiting",
};

export function statusOutcome(raw: string | null | undefined): StatusOutcome {
  const s = (raw ?? "").toUpperCase();
  if (["REJECTED", "DECLINED", "CHANGES_REQUESTED", "RETURNED", "FAILED", "REVOKED", "EXPIRED"].includes(s)) return "rejected";
  if (["OWNER_ACCEPTED", "ACCEPTED", "SIGNED", "APPROVED", "VALID", "VERIFIED", "ACCEPTED_AS_EVIDENCE", "ACKNOWLEDGED"].includes(s)) return "accepted";
  if (["COMPLETED", "COMPLETE", "DELIVERED", "LICENSED", "LIVE", "LIVE_FOR_BUYERS", "PUBLISHED", "READY", "PASSED", "DONE", "ACTIVE", "LICENSING_READY", "CLOSED"].includes(s)) return "completed";
  if (["SENT", "PENDING_OWNER_ACCEPTANCE", "WAITING", "IN_NEGOTIATION"].includes(s)) return "waiting";
  return "pending";
}

const PLAIN_STATUS: Record<string, string> = {
  DRAFT: "Draft — not submitted",
  UPLOADING: "Preparing your film",
  PREPARING: "Preparing your film",
  QC_REVIEW: "With Bridge for QC review",
  RIGHTS_REVIEW: "With Bridge for rights review",
  LICENSING_READY: "Ready & licensed",
  LIVE_FOR_BUYERS: "Live for buyers",
  IN_NEGOTIATION: "In discussion",
  LICENSED: "Licensed",
  DELIVERED: "Delivered",
  REJECTED: "Rejected — returned for correction",
  CHANGES_REQUESTED: "Changes requested",
  SENT: "Sent — waiting for signature",
  SIGNED: "Signed by owner",
  OWNER_ACCEPTED: "Accepted by owner",
  PENDING_OWNER_ACCEPTANCE: "Waiting for owner acceptance",
  VALID: "Legal approved",
  APPROVED: "Approved",
  PASSED: "QC passed",
  SUPERSEDED: "Replaced by a newer agreement",
  ARCHIVED: "Archived",
  NEW: "New — needs action",
  ACKNOWLEDGED: "Acknowledged",
  CLOSED: "Closed",
  ACTIVE: "Active",
  ACCEPTED: "Accepted",
  PENDING: "Pending",
};

export function plainStatusLabel(raw: string | null | undefined): string {
  const s = (raw ?? "").toUpperCase();
  return PLAIN_STATUS[s] ?? (s ? s.replaceAll("_", " ").toLowerCase().replace(/^./, (c) => c.toUpperCase()) : "Pending");
}
