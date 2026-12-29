import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { markOwnTitleNotificationRead } from "@/lib/bridge/title-licensing";
import { getRoleNotifications, markAllOwnNotificationsRead } from "@/lib/bridge/notifications";
import {
  formatNotificationTime,
  isActionNeeded,
  isTerminalStoryConceptNotice,
  safeTargetPath,
  sortNotifications,
  unreadCount,
} from "@/lib/bridge/notification-feed";
import type { BridgeActor } from "@/lib/bridge/session";
import { dedupeNotifications } from "@/lib/bridge/clutter-cleanup";

const VISIBLE_COUNT = 2;

// Prominent, role-aware notifications panel — always the first thing
// on every dashboard home (Abijith: notifications front-il thanne).
// Creator / cinema owner: their own bridge_notifications inbox (licence
// proposals, publish decisions, title updates), markable as read.
// Internal roles (Super Admin, QC, legal, admin): live action queues
// (publish requests, QC/rights/legal pending, waiting acceptances, new
// submissions) that clear when the underlying action is done.
// Real records only, scoped server-side to the signed-in account/role.
export function NotificationsPanel({ actor, hideActionItems = false, compact = false }: {
  actor: BridgeActor;
  /** Only for homes with a real action card that already surfaces the
   *  top action item (creator) — everywhere else action-needed items
   *  must show here, or a signature/enquiry action is invisible. */
  hideActionItems?: boolean;
  /** Minimal single-next-action presentation for the Studio home. */
  compact?: boolean;
}) {
  const qc = useQueryClient();
  const [showAll, setShowAll] = useState(false);
  const inbox = useQuery({
    queryKey: ["bridge-role-notifications", actor.userId],
    queryFn: () => getRoleNotifications(),
    refetchInterval: 30_000,
  });
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["bridge-role-notifications", actor.userId] });
    void qc.invalidateQueries({ queryKey: ["bridge-owner-notifications", actor.userId] });
  };
  const markRead = useMutation({
    // A collapsed duplicate group marks every hidden row read too.
    mutationFn: async (notificationIds: string[]) => {
      await Promise.all(
        notificationIds.map((notificationId) =>
          markOwnTitleNotificationRead({ data: { notificationId } }),
        ),
      );
    },
    onSuccess: invalidate,
  });
  const markAllRead = useMutation({
    // One bulk server update for the whole inbox — no per-row fan-out,
    // and it also covers unread items beyond the latest page.
    mutationFn: () => markAllOwnNotificationsRead(),
    onSuccess: invalidate,
  });

  const allItems = sortNotifications(dedupeNotifications(inbox.data?.notifications ?? []).items)
    .filter((item) => !compact || !isTerminalStoryConceptNotice(item));
  const items = hideActionItems ? allItems.filter((item) => !isActionNeeded(item)) : allItems;
  const unread = unreadCount(items.filter((item) => item.markable));
  const actionCount = items.filter((item) => isActionNeeded(item)).length;
  const badge = actionCount > 0 ? actionCount : unread;
  // Completed/read notifications leave the front (Abijith, 2026-12-19):
  // only action-needed and unread stay prominent; the rest collapse
  // into one muted line, tap to open. Nothing is deleted.
  const activeItems = items.filter((item) => isActionNeeded(item) || (item.markable && !item.read_at));
  const doneItems = items.filter((item) => !activeItems.includes(item));
  const visible = compact ? activeItems.slice(0, 1) : showAll ? activeItems : activeItems.slice(0, VISIBLE_COUNT);


  return (
    <section
      id="notifications"
      aria-label="Notifications"
      className={`${compact ? "mb-5 rounded-xl border-0 bg-transparent p-0" : "mb-4 scroll-mt-28 rounded-xl border bg-surface p-3"} ${badge > 0 && !compact ? "border-accent/50" : compact ? "" : "border-line"}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
          {compact ? "Next step" : "Notifications"}
          {badge > 0 ? (
            <span className="bridge-badge-pop rounded-full bg-accent px-2.5 py-0.5 text-xs font-bold text-accent-fg">
              {actionCount > 0 ? `${badge} need action` : `${badge} new`}
            </span>
          ) : (
            compact ? null : <span className="rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-muted">All caught up</span>
          )}
        </h2>
        {unread > 0 ? (
          <button
            type="button"
            disabled={markAllRead.isPending}
            onClick={() => markAllRead.mutate()}
            className="text-sm font-semibold text-muted underline-offset-4 hover:text-fg hover:underline disabled:opacity-50"
          >
            {markAllRead.isPending ? "Marking…" : "Mark all read"}
          </button>
        ) : items.length > 0 && badge === 0 ? (
          <span className="text-sm text-muted">All caught up</span>
        ) : null}
      </div>

      {inbox.isPending ? <div className="mt-3 space-y-2" aria-label="Loading notifications"><div className="bridge-skeleton h-4 w-2/3 rounded" /><div className="bridge-skeleton h-4 w-1/2 rounded" /></div> : null}
      {inbox.isError ? (
        <p role="alert" className="mt-3 text-sm">
          Notifications are temporarily unavailable.{" "}
          <button type="button" className="font-semibold text-muted underline-offset-4 hover:text-fg hover:underline" onClick={() => void inbox.refetch()}>
            Retry
          </button>
        </p>
      ) : null}
      {!inbox.isPending && !inbox.isError && items.length === 0 ? (
        <p className="mt-2 text-sm text-muted">
          {actor.internalRole
            ? "Nothing needs you here right now."
            : "Nothing needs you here right now."}
        </p>
      ) : null}

      {compact && !inbox.isPending && !inbox.isError && visible.length === 0 ? (
        <p className="mt-1 text-sm text-muted">No action needed right now.</p>
      ) : null}

      {visible.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {visible.map((item) => {
            const actionNeeded = isActionNeeded(item);
            const highlighted = actionNeeded || (item.markable && !item.read_at);
            return (
              <li key={item.id}>
                <a
                  href={safeTargetPath(item.target_path)}
                  onClick={(event) => {
                    if (!item.markable || item.read_at) return;
                    // Let modified clicks (new tab/window) behave normally.
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                    // Wait for the mark-read request before navigating, so
                    // page unload cannot cancel it and leave the item unread.
                    event.preventDefault();
                    const target = safeTargetPath(item.target_path);
                    void markRead
                      .mutateAsync(item.duplicateIds?.length ? item.duplicateIds : [item.id])
                      .catch(() => undefined)
                      .finally(() => {
                        window.location.href = target;
                      });
                  }}
                  className={compact ? "block rounded-lg border border-accent/40 bg-surface p-3 transition-colors hover:border-accent" : `block rounded-lg border p-2.5 transition-colors hover:border-accent ${
                    highlighted ? "border-accent/50 bg-accent-soft/60" : "border-line opacity-80"
                  }`}
                >
                  <span className="flex items-start justify-between gap-3">
                    <span className="flex items-start gap-2">
                      {highlighted ? (
                        <span aria-label="Needs attention" className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-accent" />
                      ) : null}
                      <span className="text-sm font-semibold">{item.title}</span>
                    </span>
                    <span className="shrink-0 text-xs text-muted">{formatNotificationTime(item.created_at)}</span>
                  </span>
                  <span className="mt-1 line-clamp-2 block text-sm text-muted">{item.message}</span>
                  <span className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                    {actionNeeded ? (
                      <span className="rounded-full border border-accent/60 px-2 py-0.5 font-semibold text-accent">
                        Action needed
                      </span>
                    ) : null}
                    <span className="font-semibold uppercase tracking-wide text-muted">
                      {item.category.replaceAll("_", " ")}
                    </span>
                    <span className={`ml-auto inline-flex min-h-11 items-center rounded-full px-4 text-sm font-semibold ${actionNeeded ? "bg-fg text-bg" : "border border-line text-fg"}`}>
                      {item.ctaLabel} →
                    </span>
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      ) : null}

      {!compact && activeItems.length > VISIBLE_COUNT ? (
        <button
          type="button"
          onClick={() => setShowAll((value) => !value)}
          className="mt-3 text-sm font-semibold text-muted underline-offset-4 hover:text-fg hover:underline"
        >
          {showAll ? "Show fewer" : `Show all ${activeItems.length} needing attention`}
        </button>
      ) : null}

      {!compact && doneItems.length > 0 ? (
        <details className="group mt-3">
          <summary className="cursor-pointer list-none text-xs font-medium text-muted underline-offset-4 hover:text-fg hover:underline [&::-webkit-details-marker]:hidden">
            ✓ {doneItems.length} done / read — <span className="group-open:hidden">show</span><span className="hidden group-open:inline">hide</span>
          </summary>
          <ul className="mt-2 space-y-1.5 opacity-70">
            {doneItems.map((item) => (
              <li key={item.id}>
                <a href={safeTargetPath(item.target_path)} className="block rounded-lg border border-line px-3 py-2 hover:border-accent">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="truncate text-sm text-muted">{item.title}</span>
                    <span className="shrink-0 text-xs text-muted">{formatNotificationTime(item.created_at)}</span>
                  </span>
                  {item.message ? (
                    <span className="mt-0.5 line-clamp-2 block text-sm text-muted">{item.message}</span>
                  ) : null}
                </a>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
