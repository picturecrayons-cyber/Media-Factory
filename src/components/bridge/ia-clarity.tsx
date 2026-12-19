import type { ReactNode } from "react";
import { ACTOR_LABEL, FLOW_LABEL, type ActorKind, type FilmStep, type FlowStage } from "@/lib/bridge/ia-clarity";

export function ActorBadge({ actor }: { actor: ActorKind }) {
  const cls = actor === "super_admin" || actor === "user"
    ? "border-accent/50 text-accent"
    : actor === "owner" ? "border-amber-500/50 text-amber-500" : "border-line text-muted";
  return <span className={`inline-flex shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${cls}`}>{ACTOR_LABEL[actor]}</span>;
}

export function FlowBadge({ stage }: { stage: FlowStage }) {
  return <span className="inline-flex shrink-0 rounded-full bg-elevated px-2.5 py-0.5 text-[11px] font-medium text-muted">{FLOW_LABEL[stage]}</span>;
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

export function FilmStepper({ steps }: { steps: FilmStep[] }) {
  return (
    <ol aria-label="Film progress" className="flex flex-wrap items-center gap-x-2 gap-y-2">
      {steps.map((step, i) => (
        <li key={step.key} className="flex items-center gap-2">
          {i > 0 ? <span aria-hidden="true" className="text-muted">→</span> : null}
          <span className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
            step.state === "done" ? "border-emerald-500/50 text-emerald-500"
            : step.state === "current" ? "border-accent text-accent" : "border-line text-muted"}`}>
            {step.state === "done" ? "✓ " : ""}{step.label}
            {step.at ? <span className="ml-1 font-normal opacity-80">{new Date(step.at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** User dashboards: one primary action + who is waiting on whom. */
export function PrimaryNextStep({ title, detail, waitingOn, actionLabel, href, onAction }: {
  title: string; detail: string; waitingOn: ActorKind; actionLabel: string; href?: string; onAction?: () => void;
}) {
  const cls = "inline-flex min-h-11 shrink-0 items-center justify-center rounded-full bg-fg px-4 py-2 text-sm font-semibold text-bg";
  return (
    <section aria-label="Your next step" className="mb-4 flex flex-col gap-3 rounded-3xl border-2 border-accent/50 bg-surface p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-accent">Do this next</p><h2 className="font-display text-xl font-semibold">{title}</h2><ActorBadge actor={waitingOn} />
        </div>
        <p className="mt-1 text-sm text-muted">{detail}</p>
      </div>
      {href ? <a href={href} className={cls}>{actionLabel} →</a>
        : <button type="button" onClick={onAction} className={cls}>{actionLabel} →</button>}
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
        <span aria-hidden="true" className="shrink-0 text-sm font-semibold text-accent group-open:hidden">Show ↓</span>
        <span aria-hidden="true" className="hidden shrink-0 text-sm font-semibold text-accent group-open:inline">Hide ↑</span>
      </summary>
      <div className="border-t border-line px-4 py-4">{children}</div>
    </details>
  );
}
