import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { markOwnTitleNotificationRead } from "@/lib/bridge/title-licensing";
import { getRoleNotifications, markAllOwnNotificationsRead } from "@/lib/bridge/notifications";
import {
  formatNotificationTime,
  isActionNeeded,
  safeTargetPath,
  sortNotifications,
  unreadCount,
} from "@/lib/bridge/notification-feed";
import type { BridgeActor } from "@/lib/bridge/session";

const VISIBLE_COUNT = 5;

// At-a-glance, role-aware notifications at the top of the dashboard home.
// Creator / cinema owner: their own bridge_notifications inbox (licence
// proposals, publish decisions, title updates), markable as read.
// Internal roles (Super Admin, QC, legal, admin): live action queues
// (publish requests, QC/rights/legal pending, waiting acceptances, new
// submissions) that clear when the underlying action is done.
// Real records only, scoped server-side to the signed-in account/role.
export function NotificationsPanel({ actor, compactEmpty = false }: { actor: BridgeActor; compactEmpty?: boolean }) {
  const qc = useQueryClient();
  const [showAll, setShowAll] = useState(false);
  const inbox = useQuery({
    queryKey: ["bridge-role-notifications", actor.userId],
    queryFn: () => getRoleNotifications(),
  });
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["bridge-role-notifications", actor.userId] });
    void qc.invalidateQueries({ queryKey: ["bridge-owner-notifications", actor.userId] });
  };
  const markRead = useMutation({
    mutationFn: (notificationId: string) => markOwnTitleNotificationRead({ data: { notificationId } }),
    onSuccess: invalidate,
  });
  const markAllRead = useMutation({
    // One bulk server update for the whole inbox — no per-row fan-out,
    // and it also covers unread items beyond the latest page.
    mutationFn: () => markAllOwnNotificationsRead(),
    onSuccess: invalidate,
  });

  const items = sortNotifications(inbox.data?.notifications ?? []);
  const unread = unreadCount(items.filter((item) => item.markable));
  const actionCount = items.filter((item) => isActionNeeded(item)).length;
  const badge = actor.internalRole ? actionCount : unread;
  const visible = showAll ? items : items.slice(0, VISIBLE_COUNT);

  // Selling-first homes: an empty inbox collapses to one line so products
  // get the space; anything needing action still renders the full panel.
  if (compactEmpty && !inbox.isPending && !inbox.isError && items.length === 0) {
    return (
      <section id="notifications" aria-label="Notifications" className="mb-4 scroll-mt-28 rounded-xl border border-line bg-surface px-4 py-2.5">
        <p className="text-sm text-muted">
          <strong className="font-semibold text-fg">Notifications</strong> · No notifications yet — licence proposals and publish decisions will appear here.
        </p>
      </section>
    );
  }

  return (
    <section
      id="notifications"
      aria-label="Notifications"
      className="mb-4 scroll-mt-28 rounded-xl border border-line bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          Notifications
          {badge > 0 ? (
            <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-accent-fg">
              {actor.internalRole ? `${badge} need action` : `${badge} new`}
            </span>
          ) : null}
        </h2>
        {unread > 0 ? (
          <button
            type="button"
            disabled={markAllRead.isPending}
            onClick={() => markAllRead.mutate()}
            className="text-sm font-semibold text-accent hover:underline disabled:opacity-50"
          >
            {markAllRead.isPending ? "Marking…" : "Mark all read"}
          </button>
        ) : items.length > 0 && badge === 0 ? (
          <span className="text-sm text-muted">All caught up</span>
        ) : null}
      </div>

      {inbox.isPending ? <p className="mt-3 text-sm text-muted">Loading notifications…</p> : null}
      {inbox.isError ? (
        <p role="alert" className="mt-3 text-sm">
          Notifications are temporarily unavailable.{" "}
          <button type="button" className="font-semibold text-accent hover:underline" onClick={() => void inbox.refetch()}>
            Retry
          </button>
        </p>
      ) : null}
      {!inbox.isPending && !inbox.isError && items.length === 0 ? (
        <p className="mt-3 text-sm text-muted">
          {actor.internalRole
            ? "No pending actions for your role. Publish requests, QC/rights/legal queues and new submissions will appear here."
            : "No notifications yet. Licence proposals, publish decisions and title updates will appear here."}
        </p>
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
                      .mutateAsync(item.id)
                      .catch(() => undefined)
                      .finally(() => {
                        window.location.href = target;
                      });
                  }}
                  className={`block rounded-lg border p-3 transition hover:border-accent ${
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
                      <span className="rounded-full bg-accent px-2 py-0.5 font-semibold text-accent-fg">
                        Action needed
                      </span>
                    ) : null}
                    <span className="font-semibold uppercase tracking-wide text-muted">
                      {item.category.replaceAll("_", " ")}
                    </span>
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      ) : null}

      {items.length > VISIBLE_COUNT ? (
        <button
          type="button"
          onClick={() => setShowAll((value) => !value)}
          className="mt-3 text-sm font-semibold text-accent hover:underline"
        >
          {showAll ? "Show fewer" : `Show all ${items.length} notifications`}
        </button>
      ) : null}
    </section>
  );
}
