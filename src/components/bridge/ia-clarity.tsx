import type { ReactNode } from "react";
import { ACTOR_LABEL, FLOW_LABEL, OUTCOME_LABEL, plainStatusLabel, statusOutcome, type ActorKind, type FilmStep, type FlowStage, type StatusOutcome } from "@/lib/bridge/ia-clarity";

/**
 * Bridge first-click hierarchy (Abijith, 2026-12-19): every screen has
 * ONE filled primary command. Labels are small caps, captions are muted,
 * every other command is a ghost/outline secondary, and steps are
 * numbered 1-2-3 so the first click is never a guess.
 */
export const hierarchy = {
  label: "text-[11px] font-bold uppercase tracking-[0.18em] text-muted",
  caption: "text-sm leading-6 text-muted",
  primary:
    "inline-flex min-h-11 shrink-0 items-center justify-center rounded-full bg-fg px-5 py-2 text-sm font-semibold text-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60",
  secondary:
    "inline-flex min-h-11 shrink-0 items-center justify-center rounded-full border border-line bg-transparent px-4 py-2 text-sm font-semibold text-muted transition hover:border-accent hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60",
  selected:
    "border-accent bg-accent-soft/50 font-semibold text-fg",
} as const;

export function SectionLabel({ children }: { children: ReactNode }) {
  return <p className={hierarchy.label}>{children}</p>;
}

export function Caption({ children }: { children: ReactNode }) {
  return <p className={hierarchy.caption}>{children}</p>;
}

export function StepHeading({ step, title, caption }: { step: number; title: string; caption?: string }) {
  return (
    <div>
      <SectionLabel>Step {step}</SectionLabel>
      <h2 className="mt-0.5 font-display text-lg font-semibold">{title}</h2>
      {caption ? <Caption>{caption}</Caption> : null}
    </div>
  );
}

export function ActorBadge({ actor }: { actor: ActorKind }) {
  const cls = actor === "super_admin" || actor === "user"
    ? "border-accent/50 text-accent"
    : actor === "owner" ? "border-amber-500/50 text-amber-500" : "border-line text-muted";
  return <span className={`inline-flex shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${cls}`}>{ACTOR_LABEL[actor]}</span>;
}

/**
 * The one status badge for every dashboard (Abijith, 2026-12-20):
 * ✓ Completed / ✓ Accepted / ✕ Rejected / ○ Pending / ⏳ Waiting,
 * with the plain status beside it. Done work is muted, rejected is
 * red, pending keeps the accent — weight matches what needs action.
 */
const OUTCOME_CLS: Record<StatusOutcome, string> = {
  completed: "border-brand-cyan/60 bg-brand-sky text-brand-blue",
  accepted: "border-brand-cyan/60 bg-brand-sky text-brand-blue",
  rejected: "border-red-500/60 bg-red-500/10 text-red-600",
  pending: "border-accent/50 text-accent",
  waiting: "border-amber-500/60 bg-amber-500/10 text-amber-600",
};

export function StatusBadge({ status, label }: { status?: string | null; label?: string }) {
  const outcome = statusOutcome(status);
  const plain = label ?? plainStatusLabel(status);
  return (
    <span className={`inline-flex shrink-0 flex-wrap items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${OUTCOME_CLS[outcome]}`}>
      {OUTCOME_LABEL[outcome]}
      {plain && plain !== OUTCOME_LABEL[outcome].replace(/^[✓✕○⏳]\s*/, "") ? <span className="font-medium opacity-80">· {plain}</span> : null}
    </span>
  );
}

/** Status + who acts next, one line, same on every dashboard. */
export function StatusLine({ status, nextOwner, nextAction }: {
  status?: string | null; nextOwner: string; nextAction: string;
}) {
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm">
      <StatusBadge status={status} />
      <span className="text-muted">Next: <strong className="text-fg">{nextOwner}</strong> — {nextAction}</span>
    </p>
  );
}

export function FlowBadge({ stage }: { stage: FlowStage }) {
  return <span className="inline-flex shrink-0 rounded-full bg-elevated px-2.5 py-0.5 text-[11px] font-medium text-muted">{FLOW_LABEL[stage]}</span>;
}


/**
 * Next movement banner (Abijith, 2026-12-19): after every step it must be
 * instantly clear whose move is next — Super Admin, owner, or Bridge —
 * so nobody waits on the wrong person. Prominent strip, plain words:
 * turn + the one next action + what the viewer does (or "nothing").
 */
export type NextTurn = "you" | "bridge" | "owner" | "super_admin" | "done";

const TURN_LABEL: Record<NextTurn, string> = {
  you: "👉 Your turn",
  bridge: "⏳ Bridge's turn",
  owner: "👉 Owner's turn",
  super_admin: "👉 Super Admin's turn",
  done: "✓ Done",
};

const TURN_CLS: Record<NextTurn, string> = {
  you: "border-accent bg-accent-soft/60",
  bridge: "border-line bg-elevated",
  owner: "border-amber-500/60 bg-amber-500/10",
  super_admin: "border-accent bg-accent-soft/60",
  done: "border-brand-cyan/60 bg-brand-sky",
};

export function NextMovementBanner({ turn, action, detail, compact = false }: {
  turn: NextTurn; action: string; detail?: string; compact?: boolean;
}) {
  return (
    <section aria-label="Next movement" role="status"
      className={`flex flex-col gap-1 rounded-2xl border-2 ${compact ? "p-3" : "p-4"} ${TURN_CLS[turn]}`}>
      <p className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-fg px-3 py-1 text-xs font-bold uppercase tracking-wide text-bg">
          {TURN_LABEL[turn]}
        </span>
        <strong className={compact ? "text-sm" : "font-display text-lg"}>{action}</strong>
      </p>
      {detail ? <p className="text-sm leading-6 text-muted">{detail}</p> : null}
    </section>
  );
}

/** Every desk page: breadcrumb back, one-line purpose, who acts next. */
export function DeskHeader({ desk, purpose, whoNext, children }: {
  desk: string; purpose: string; whoNext: ActorKind; children?: ReactNode;
}) {
  return (
    <div className="mb-5 space-y-2">
      <nav aria-label="Breadcrumb" className="text-xs text-muted">
        <a href="/admin" className="font-semibold text-accent hover:underline">← Super Admin home</a>
        <span aria-hidden="true"> / </span><span aria-current="page">{desk}</span>
      </nav>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-display text-xl font-semibold">{desk}</h2>
        <span className="text-xs text-muted">Next action:</span><ActorBadge actor={whoNext} />
      </div>
      <p className="text-sm text-muted">{purpose}</p>
      {children}
    </div>
  );
}

/**
 * Completed work leaves the front (Abijith, 2026-12-19): done items
 * collapse into one muted line, tap to open. Only the next step and
 * what is still pending stay prominent — done and to-do never share
 * the same weight on screen.
 */
export function DoneCollapse({ count, label, children }: {
  count: number; label?: string; children: ReactNode;
}) {
  if (!count) return null;
  return (
    <details className="group">
      <summary className="cursor-pointer list-none text-xs font-medium text-muted underline-offset-4 hover:text-fg hover:underline [&::-webkit-details-marker]:hidden">
        ✓ {count} completed{label ? ` · ${label}` : ""} — <span className="group-open:hidden">show</span><span className="hidden group-open:inline">hide</span>
      </summary>
      <div className="mt-1.5 opacity-70">{children}</div>
    </details>
  );
}

export function FilmStepper({ steps }: { steps: FilmStep[] }) {
  const done = steps.filter((step) => step.state === "done");
  const remaining = steps.filter((step) => step.state !== "done");
  if (!remaining.length) {
    return <p className="text-xs font-medium text-muted">✓ Completed — nothing pending here.</p>;
  }
  return (
    <div className="space-y-1.5">
    <ol aria-label="Film progress" className="flex flex-wrap items-center gap-x-2 gap-y-2">
      {remaining.map((step, i) => (
        <li key={step.key} className="flex items-center gap-2">
          {i > 0 ? <span aria-hidden="true" className="text-muted">→</span> : null}
          <span className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
            step.state === "done" ? "border-brand-cyan/60 bg-brand-sky text-brand-blue"
            : step.state === "rejected" ? "border-red-500/60 bg-red-500/10 text-red-600"
            : step.state === "current" ? "border-accent text-accent" : "border-line text-muted"}`}>
            {step.state === "done" ? "✓ " : step.state === "rejected" ? "✕ " : ""}{step.label}
            {step.at ? <span className="ml-1 font-normal opacity-80">{new Date(step.at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span> : null}
          </span>
        </li>
      ))}
    </ol>
    <DoneCollapse count={done.length}>
      <p className="text-xs text-muted">
        {done.map((step) => "✓ Completed: " + step.label).join(" · ")}
      </p>
    </DoneCollapse>
    </div>
  );
}

/** User dashboards: one primary action + who is waiting on whom. */
export function PrimaryNextStep({ title, detail, waitingOn, actionLabel, href, onAction }: {
  title: string; detail: string; waitingOn: ActorKind; actionLabel: string; href?: string; onAction?: () => void;
}) {
  const cls = hierarchy.primary;
  const turn: NextTurn = waitingOn === "user" ? "you" : waitingOn === "system" ? "bridge" : waitingOn;
  return (
    <section aria-label="Your next step" className="mb-4 rounded-3xl border-2 border-accent/50 bg-surface p-5 shadow-sm">
      <NextMovementBanner turn={turn} action={title} detail={detail} compact />
      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <SectionLabel>1 · Do this next</SectionLabel><ActorBadge actor={waitingOn} />
        </div>
        <h2 className="mt-1 font-display text-xl font-semibold">{title}</h2>
        <p className={`mt-1 ${hierarchy.caption}`}>{detail}</p>
      </div>
      {href ? <a href={href} className={cls}>{actionLabel} →</a>
        : <button type="button" onClick={onAction} className={cls}>{actionLabel} →</button>}
      </div>
    </section>
  );
}

/** Progressive disclosure: secondary work stays one tap away, never clutter. */
export function MoreSection({ title, hint, children, defaultOpen = false }: {
  title: string; hint?: string; children: ReactNode; defaultOpen?: boolean;
}) {
  return (
    <details open={defaultOpen} className="group mb-4 scroll-mt-24 rounded-2xl border border-line bg-surface"
      onToggle={(e) => { if (e.currentTarget.open) e.currentTarget.scrollIntoView({ block: "start", behavior: "smooth" }); }}>
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <span><strong className="block text-sm">{title}</strong>{hint ? <span className="block text-xs text-muted">{hint}</span> : null}</span>
        <span aria-hidden="true" className="shrink-0 text-sm font-semibold text-muted group-open:hidden">Show ↓</span>
        <span aria-hidden="true" className="hidden shrink-0 text-sm font-semibold text-muted group-open:inline">Hide ↑</span>
      </summary>
      <div className="border-t border-line px-4 py-4">{children}</div>
    </details>
  );
}
