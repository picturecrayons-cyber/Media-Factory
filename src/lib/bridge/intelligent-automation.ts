/** Intelligent automation: the app knows the owners, terms and state, so
 * Super Admin should never re-type known data or repeat the same click
 * per film. Pure decision logic for the one primary "Do next" button and
 * per-film progress. Human gates stay human: owner sign/accept, legal
 * approve, publish — automation only prepares, sends and reminds. */

export type AutomationState = {
  pendingMigrations: number;
  proposalsToSend: number;
  ownersToRemind: number;
  testTitlesToArchive: number;
};

export type NextAction =
  | { kind: "apply-migrations"; label: string }
  | { kind: "send-proposals"; label: string }
  | { kind: "remind-owners"; label: string }
  | { kind: "archive-test-titles"; label: string }
  | { kind: "waiting"; label: string };

export function chooseNextAction(state: AutomationState): NextAction {
  if (state.pendingMigrations > 0)
    return { kind: "apply-migrations", label: `Do next: apply ${state.pendingMigrations} database update${state.pendingMigrations === 1 ? "" : "s"}` };
  if (state.proposalsToSend > 0)
    return { kind: "send-proposals", label: `Do next: send licence proposals to ${state.proposalsToSend} owner${state.proposalsToSend === 1 ? "" : "s"}` };
  if (state.ownersToRemind > 0)
    return { kind: "remind-owners", label: `Do next: remind ${state.ownersToRemind} owner${state.ownersToRemind === 1 ? "" : "s"} for documents` };
  if (state.testTitlesToArchive > 0)
    return { kind: "archive-test-titles", label: `Do next: archive ${state.testTitlesToArchive} test title${state.testTitlesToArchive === 1 ? "" : "s"}` };
  return { kind: "waiting", label: "All caught up — waiting on owners / legal" };
}

export type CommandStep = { kind: Exclude<NextAction["kind"], "waiting">; label: string; count: number };

/**
 * One-click command chain (Abijith, 2026-12-20): every safe automatic
 * step, in dependency order, behind ONE button. The backend already
 * knows owners, terms and state — Super Admin clicks once and the app
 * processes migrations -> proposals -> reminders -> clean-up, then
 * surfaces only the next human decision. Owner sign/accept, legal
 * approval and publish are never in this chain.
 */
export function commandChain(state: AutomationState): CommandStep[] {
  const steps: CommandStep[] = [];
  if (state.pendingMigrations > 0)
    steps.push({ kind: "apply-migrations", count: state.pendingMigrations, label: `Apply ${state.pendingMigrations} database update${state.pendingMigrations === 1 ? "" : "s"}` });
  if (state.proposalsToSend > 0)
    steps.push({ kind: "send-proposals", count: state.proposalsToSend, label: `Send licence proposals to ${state.proposalsToSend} owner${state.proposalsToSend === 1 ? "" : "s"}` });
  // Owners who receive a proposal in this same run also get the
  // document reminder in this run — one click means the whole chain.
  const remindCount = state.ownersToRemind + state.proposalsToSend;
  if (remindCount > 0)
    steps.push({ kind: "remind-owners", count: remindCount, label: `Remind ${remindCount} owner${remindCount === 1 ? "" : "s"} for documents` });
  if (state.testTitlesToArchive > 0)
    steps.push({ kind: "archive-test-titles", count: state.testTitlesToArchive, label: `Archive ${state.testTitlesToArchive} test title${state.testTitlesToArchive === 1 ? "" : "s"}` });
  return steps;
}

/** A proposal needs sending only when none is pending or accepted. */
export function proposalNeedsSending(licenceStatus: string | null | undefined): boolean {
  return !licenceStatus || ["REJECTED", "EXPIRED", "REVOKED"].includes(licenceStatus);
}

export type FilmProgress = {
  percent: number;
  steps: { label: string; done: boolean }[];
  nextActor: string;
};

export function filmProgress(input: {
  ownerAssigned: boolean;
  licenceStatus: string | null | undefined;
  published: boolean;
}): FilmProgress {
  const accepted = ["OWNER_ACCEPTED", "APPROVED", "ACTIVE"].includes(input.licenceStatus ?? "");
  const legalApproved = ["APPROVED", "ACTIVE"].includes(input.licenceStatus ?? "");
  const steps = [
    { label: "Owner assigned", done: input.ownerAssigned },
    { label: "Proposal sent", done: Boolean(input.licenceStatus) },
    { label: "Owner signed / accepted", done: accepted || input.published },
    { label: "Legal approved (VALID)", done: legalApproved || input.published },
    { label: "Published on Loop", done: input.published },
  ];
  const done = steps.filter((s) => s.done).length;
  const nextActor = input.published
    ? "Live on Loop"
    : !input.ownerAssigned
      ? "Super Admin: assign owner"
      : !input.licenceStatus
        ? "Super Admin: send proposal (one click, prefilled)"
        : !accepted
          ? "Owner: sign / accept in dashboard"
          : legalApproved
            ? "Super Admin: publish to Loop"
            : "Super Admin: legal approve, then publish";
  return { percent: Math.round((done / steps.length) * 100), steps, nextActor };
}

/** Default licence window: starts now, term editable (default 3 years). */
export function licenceWindow(termYears: number, now = new Date()) {
  const end = new Date(now);
  end.setFullYear(end.getFullYear() + termYears);
  return { windowStart: now.toISOString(), windowEnd: end.toISOString() };
}

