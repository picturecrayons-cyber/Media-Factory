import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  listOwnTitleNotifications,
  markOwnTitleNotificationRead,
} from "@/lib/bridge/title-licensing";
import {
  formatNotificationTime,
  isActionNeeded,
  safeTargetPath,
  sortNotifications,
  unreadCount,
} from "@/lib/bridge/notification-feed";
import type { BridgeActor } from "@/lib/bridge/session";

const VISIBLE_COUNT = 5;

// At-a-glance notifications for the signed-in creator / cinema owner.
// Reads the existing bridge_notifications inbox (licence proposals, owner
// acceptance, Bridge approval, Loop publish decisions) — real rows only,
// scoped server-side to this user. Nothing is invented for the empty state.
export function NotificationsPanel({ actor }: { actor: BridgeActor }) {
  const qc = useQueryClient();
  const [showAll, setShowAll] = useState(false);
  const inbox = useQuery({
    queryKey: ["bridge-owner-notifications", actor.userId],
    queryFn: () => listOwnTitleNotifications(),
  });
  const invalidate = () =>
    void qc.invalidateQueries({ queryKey: ["bridge-owner-notifications", actor.userId] });
  const markRead = useMutation({
    mutationFn: (notificationId: string) => markOwnTitleNotificationRead({ data: { notificationId } }),
    onSuccess: invalidate,
  });
  const markAllRead = useMutation({
    mutationFn: async (notificationIds: string[]) => {
      await Promise.all(
        notificationIds.map((notificationId) => markOwnTitleNotificationRead({ data: { notificationId } })),
      );
    },
    onSuccess: invalidate,
  });

  const items = sortNotifications(inbox.data?.notifications ?? []);
  const unread = unreadCount(items);
  const visible = showAll ? items : items.slice(0, VISIBLE_COUNT);

  return (
    <section
      id="notifications"
      aria-label="Notifications"
      className="mb-4 scroll-mt-28 rounded-xl border border-line bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          Notifications
          {unread > 0 ? (
            <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-accent-fg">
              {unread} new
            </span>
          ) : null}
        </h2>
        {unread > 0 ? (
          <button
            type="button"
            disabled={markAllRead.isPending}
            onClick={() => markAllRead.mutate(items.filter((item) => !item.read_at).map((item) => item.id))}
            className="text-sm font-semibold text-accent hover:underline disabled:opacity-50"
          >
            {markAllRead.isPending ? "Marking…" : "Mark all read"}
          </button>
        ) : items.length > 0 ? (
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
          No notifications yet. Licence proposals, publish decisions and title updates will appear here.
        </p>
      ) : null}

      {visible.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {visible.map((item) => {
            const actionNeeded = isActionNeeded(item);
            return (
              <li key={item.id}>
                <a
                  href={safeTargetPath(item.target_path)}
                  onClick={() => {
                    if (!item.read_at) markRead.mutate(item.id);
                  }}
                  className={`block rounded-lg border p-3 transition hover:border-accent ${
                    item.read_at ? "border-line opacity-80" : "border-accent/50 bg-accent-soft/60"
                  }`}
                >
                  <span className="flex items-start justify-between gap-3">
                    <span className="flex items-start gap-2">
                      {!item.read_at ? (
                        <span aria-label="Unread" className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-accent" />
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
