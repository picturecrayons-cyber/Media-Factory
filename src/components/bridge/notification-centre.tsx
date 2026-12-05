import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { dispatchBridgeNotificationOutbox, listBridgeNotifications, markBridgeNotificationRead } from "@/lib/bridge/notifications";

export function BridgeNotificationCentre({ userId, canDispatch = false }: { userId: string; canDispatch?: boolean }) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["bridge-notifications", userId],
    queryFn: () => listBridgeNotifications(),
    refetchInterval: 30_000,
    retry: false,
  });
  const refresh = async () => client.invalidateQueries({ queryKey: ["bridge-notifications", userId] });
  const readMutation = useMutation({
    mutationFn: (notificationId: string) => markBridgeNotificationRead({ data: { notificationId } }),
    onSuccess: refresh,
  });
  const dispatchMutation = useMutation({
    mutationFn: () => dispatchBridgeNotificationOutbox(),
    onSuccess: refresh,
  });
  const rows = query.data?.notifications ?? [];
  const unread = query.data?.unreadCount ?? 0;
  return (
    <details className="relative shrink-0">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-full border border-line px-3 py-2 text-xs font-semibold hover:bg-bg">
        <span>Notifications</span>
        {unread > 0 ? <span className="rounded-full bg-accent px-2 py-0.5 text-[10px] font-bold text-bg">{unread}</span> : null}
      </summary>
      <div className="absolute right-0 z-[70] mt-2 w-[min(90vw,420px)] rounded-xl border border-line bg-surface p-3 shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-line pb-2">
          <div><h2 className="text-sm font-semibold">Notifications</h2><p className="text-xs text-muted">{unread} unread</p></div>
          {canDispatch ? <button type="button" onClick={() => dispatchMutation.mutate()} disabled={dispatchMutation.isPending} className="rounded-lg border border-line px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50">{dispatchMutation.isPending ? "Processing…" : "Process email queue"}</button> : null}
        </div>
        {dispatchMutation.isSuccess ? <p role="status" className="mt-2 text-xs text-muted">Email queue: {dispatchMutation.data.sent} sent, {dispatchMutation.data.failed} failed, {dispatchMutation.data.claimed} processed.</p> : null}
        {dispatchMutation.isError ? <p role="alert" className="mt-2 text-xs text-danger">Email queue could not be processed.</p> : null}
        {query.isPending ? <p className="py-5 text-center text-sm text-muted">Loading notifications…</p> : null}
        {query.isError ? <p role="alert" className="py-5 text-sm text-muted">Notifications are temporarily unavailable.</p> : null}
        {query.isSuccess && rows.length === 0 ? <p className="py-5 text-center text-sm text-muted">You have no notifications yet.</p> : null}
        {rows.length > 0 ? (
          <ul className="mt-2 max-h-[min(65vh,520px)] space-y-2 overflow-y-auto">
            {rows.map((item) => (
              <li key={item.id} className={`rounded-lg border p-3 ${item.readAt ? "border-line bg-bg/50" : "border-accent/40 bg-bg"}`}>
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-semibold">{item.title}</p>
                  {!item.readAt ? <button type="button" onClick={() => readMutation.mutate(item.id)} disabled={readMutation.isPending} className="shrink-0 text-[10px] font-semibold text-accent underline disabled:opacity-50">Mark read</button> : <span className="shrink-0 text-[10px] text-muted">Read</span>}
                </div>
                <p className="mt-1 text-xs leading-relaxed text-muted">{item.message}</p>
                <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-muted">
                  <span className="uppercase tracking-wide">{item.category.replaceAll("_"," ")}</span>
                  <span>{new Date(item.createdAt).toLocaleString("en-IN")}</span>
                </div>
                <a href={item.targetPath} className="mt-2 inline-block text-xs font-semibold text-accent underline">Open related workspace</a>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </details>
  );
}
