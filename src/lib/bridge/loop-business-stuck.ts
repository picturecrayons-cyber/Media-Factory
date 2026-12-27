import type { LoopBusinessUser } from "./loop-business";

// Stuck-at tracking, phase 0 (founder 2026-12-27): derive where each Loop
// user currently stands from outcome data Bridge already receives. No new
// tracking, no schema change, zero cost. Attempts (voucher views/tries,
// checkout opens/abandons, Watch presses, playback errors) are NOT recorded
// anywhere yet, so labels say "unknown" instead of inventing a reason.

export type LoopStuckStage =
  | "no-plan"
  | "plan-expired"
  | "plan-no-rent"
  | "rented-not-watched"
  | "rented-unknown"
  | "watching"
  | "completed";

export interface LoopStuckStatus {
  stage: LoopStuckStage;
  /** Plain-language pill, e.g. "Rented — not started watching yet". */
  label: string;
  /** Honest detail line; names what is not tracked instead of guessing. */
  detail: string;
  tone: "waiting" | "progress" | "done";
}

const streamLabel = (seconds: number) => {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};

export function loopStuckStatus(user: LoopBusinessUser): LoopStuckStatus {
  const streaming = user.streamingSeconds ?? 0;
  const failedNote =
    user.failedPayments && user.failedPayments > 0
      ? ` ${user.failedPayments} failed payment${user.failedPayments === 1 ? "" : "s"} recorded${user.lastFailedPaymentAt ? `, last ${new Date(user.lastFailedPaymentAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}` : ""}.`
      : "";

  if (streaming > 0 && user.completedFilms > 0) {
    return {
      stage: "completed",
      label: `Completed — ${user.completedFilms} film${user.completedFilms === 1 ? "" : "s"} finished`,
      detail: `${streamLabel(streaming)} position reached across ${user.rentals} rental${user.rentals === 1 ? "" : "s"}.${failedNote}`,
      tone: "done",
    };
  }
  if (streaming > 0) {
    return {
      stage: "watching",
      label: `Watching — ${streamLabel(streaming)} in`,
      detail: `Resume position reached, not total minutes streamed.${failedNote}`,
      tone: "progress",
    };
  }
  if (user.rentals > 0 && user.streamingSeconds === null) {
    return {
      stage: "rented-unknown",
      label: "Rented — watching unknown (streaming not tracked yet)",
      detail: `Watch progress is not available, so whether they watched cannot be confirmed either way.${failedNote}`,
      tone: "waiting",
    };
  }
  if (user.rentals > 0) {
    return {
      stage: "rented-not-watched",
      label: "Rented — not started watching yet",
      detail: `No watch progress recorded. Whether they pressed Watch and hit buffering, or never pressed it, is not tracked yet — reason unknown.${failedNote}`,
      tone: "waiting",
    };
  }
  if (user.planActive) {
    return {
      stage: "plan-no-rent",
      label: "Plan active — not rented yet",
      detail: `Plan is live but no film rented yet.${failedNote}`,
      tone: "waiting",
    };
  }
  if (user.planKey) {
    return {
      stage: "plan-expired",
      label: "Plan expired — not renewed yet",
      detail: `Had a plan, none active now, and no rental recorded.${failedNote}`,
      tone: "waiting",
    };
  }
  const profile = user.profileComplete ? "Profile only" : "Profile incomplete";
  const voucher =
    user.voucherRedeemed === false
      ? "voucher not redeemed"
      : user.voucherRedeemed
        ? "voucher redeemed, no active plan"
        : "voucher state unknown";
  return {
    stage: "no-plan",
    label: `${profile} — no plan yet (${voucher})`,
    detail:
      `Why is unknown: voucher views, failed voucher tries and checkout attempts are not tracked yet.` +
      (user.lastSignInAt ? "" : " No sign-in recorded after joining.") +
      failedNote,
    tone: "waiting",
  };
}

export interface LoopStuckCounts {
  total: number;
  /** Waiting at the plan step: no active plan and nothing rented. */
  waitingAtPlan: number;
  planNoRent: number;
  rentedNotWatched: number;
  rentedUnknown: number;
  watching: number;
  completed: number;
}

export function loopStuckCounts(users: LoopBusinessUser[]): LoopStuckCounts {
  const counts: LoopStuckCounts = {
    total: users.length,
    waitingAtPlan: 0,
    planNoRent: 0,
    rentedNotWatched: 0,
    rentedUnknown: 0,
    watching: 0,
    completed: 0,
  };
  for (const user of users) {
    switch (loopStuckStatus(user).stage) {
      case "no-plan":
      case "plan-expired":
        counts.waitingAtPlan += 1;
        break;
      case "plan-no-rent":
        counts.planNoRent += 1;
        break;
      case "rented-not-watched":
        counts.rentedNotWatched += 1;
        break;
      case "rented-unknown":
        counts.rentedUnknown += 1;
        break;
      case "watching":
        counts.watching += 1;
        break;
      case "completed":
        counts.completed += 1;
        break;
    }
  }
  return counts;
}
