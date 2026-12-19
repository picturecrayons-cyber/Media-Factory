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

export type FilmStep = { key: string; label: string; actor: ActorKind; state: "done" | "current" | "pending"; at: string | null };

/** Proposal sent → Owner signs → Legal approve → Publish, from real licence status. */
export function filmFlowSteps(input: {
  licenceStatus: string | null;
  licenceUpdatedAt?: string | null;
  published: boolean;
  ready: boolean;
}): FilmStep[] {
  const s = (input.licenceStatus ?? "").toUpperCase();
  const sent = Boolean(s);
  const signed = ["OWNER_ACCEPTED", "ACCEPTED", "SIGNED", "VALID", "APPROVED", "ACTIVE"].includes(s);
  const valid = ["VALID", "APPROVED", "ACTIVE"].includes(s) || input.ready || input.published;
  const at = input.licenceUpdatedAt ?? null;
  const mk = (key: string, label: string, actor: ActorKind, done: boolean, current: boolean): FilmStep => ({
    key, label, actor, state: done ? "done" : current ? "current" : "pending", at: done || current ? at : null,
  });
  return [
    mk("proposal", "Proposal sent", "super_admin", sent, !sent),
    mk("sign", "Owner signs", "owner", signed, sent && !signed),
    mk("legal", "Legal approve", "super_admin", valid, signed && !valid),
    mk("publish", "Publish to Loop", "super_admin", input.published, valid && !input.published),
  ];
}

export function filmWaitingOn(steps: FilmStep[]): ActorKind {
  return steps.find((s) => s.state === "current")?.actor ?? "system";
}
