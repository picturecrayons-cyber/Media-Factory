import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { UserButton } from "@/lib/auth/gates";
import { getRoleNotifications, markAllOwnNotificationsRead } from "@/lib/bridge/notifications";
import { markOwnTitleNotificationRead } from "@/lib/bridge/title-licensing";
import { formatNotificationTime, isActionNeeded, safeTargetPath, unreadCount } from "@/lib/bridge/notification-feed";
import type { BridgeActor } from "@/lib/bridge/session";
import { cn } from "@/lib/cn";

type NavItem = { to: string; label: string };

function navigationFor(actor: BridgeActor): NavItem[] {
  if (actor.internalRole === "super_admin") return [
    { to: "/dashboard", label: "Sales" }, { to: "/admin", label: "Do next" },
    { to: "/admin/licensing", label: "Licensing" }, { to: "/admin/publishing", label: "Publishing" },
    { to: "/admin/channels", label: "Channels" }, { to: "/admin/loop-business", label: "Loop Business" },
  ];
  if (actor.internalRole) return [
    { to: "/internal", label: "Desk" }, { to: "/deliveries", label: "Deliveries" }, { to: "/account", label: "Account" },
  ];
  if (actor.accountType === "studio") return [
    { to: "/studio", label: "Overview" }, { to: "/submit-film", label: "Submit Finished Film" },
    { to: "/submit-concept", label: "Submit Story / Concept" }, { to: "/media-storage", label: "Studio Storage" },
    { to: "/deliveries", label: "Deal Deliveries" }, { to: "/account", label: "Account" },
  ];
  if (actor.accountType === "independent_creator") return [
    { to: "/creator", label: "Overview" }, { to: "/submit-film", label: "Submit Finished Film" },
    { to: "/submit-concept", label: "Submit Story / Concept" }, { to: "/media-storage", label: "My Storage" },
    { to: "/deliveries", label: "Deal Deliveries" }, { to: "/account", label: "Account" },
  ];
  const home = actor.accountType === "buyer" ? "/buyer" : "/investor";
  return [{ to: home, label: "Overview" }, { to: "/deliveries", label: "Deliveries" }, { to: "/account", label: "Account" }];
}

function NavLink({ item }: { item: NavItem }) {
  return <Link to={item.to} className="bridge-nav-item whitespace-nowrap rounded-md px-3 py-2 text-sm" activeProps={{ className: "bridge-nav-item bridge-nav-active whitespace-nowrap rounded-md px-3 py-2 text-sm" }}>{item.label}</Link>;
}

function playNotificationTone() {
  try {
    const AudioContextClass = window.AudioContext;
    if (!AudioContextClass) return;
    const context = new AudioContextClass();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.08, context.currentTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.16);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.17);
    oscillator.onended = () => void context.close();
  } catch { /* Audio is optional; notification delivery must never depend on it. */ }
}

function NotificationBell({ actor }: { actor: BridgeActor }) {
  const [open, setOpen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const previousUnread = useRef<number | null>(null);
  const qc = useQueryClient();
  const inbox = useQuery({
    queryKey: ["bridge-role-notifications", actor.userId],
    queryFn: () => getRoleNotifications(),
    refetchInterval: 30_000,
  });
  useEffect(() => {
    try { setSoundEnabled(window.localStorage.getItem("bridge-notification-sound") === "on"); } catch { setSoundEnabled(false); }
  }, []);
  const items = inbox.data?.notifications ?? [];
  const actionCount = items.filter((item) => isActionNeeded(item)).length;
  const unread = actor.internalRole ? actionCount : actionCount > 0 ? actionCount : unreadCount(items.filter((item) => item.markable));
  useEffect(() => {
    if (previousUnread.current === null) { previousUnread.current = unread; return; }
    if (soundEnabled && unread > previousUnread.current) playNotificationTone();
    previousUnread.current = unread;
  }, [unread, soundEnabled]);
  const markRead = useMutation({
    mutationFn: (id: string) => markOwnTitleNotificationRead({ data: { notificationId: id } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["bridge-role-notifications", actor.userId] }),
  });
  const markAll = useMutation({
    mutationFn: () => markAllOwnNotificationsRead(),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["bridge-role-notifications", actor.userId] }),
  });
  const toggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    try { window.localStorage.setItem("bridge-notification-sound", next ? "on" : "off"); } catch { /* preference remains session-local */ }
    if (next) playNotificationTone();
  };
  return (
    <div className="relative">
      <button type="button" aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"} aria-expanded={open} aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
        className="relative inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line text-muted transition hover:border-accent hover:text-fg">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
        {unread > 0 ? <span className="bridge-badge-pop absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1 text-[11px] font-semibold text-accent-fg">{unread > 9 ? "9+" : unread}</span> : null}
      </button>
      {open ? (
        <section role="dialog" aria-label="Notifications" className="absolute right-0 top-12 z-[70] w-[min(92vw,380px)] rounded-xl border border-line bg-surface p-3 shadow-xl">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold">Notifications {unread > 0 ? `(${unread})` : ""}</h2>
            <button type="button" onClick={toggleSound} className="rounded-md border border-line px-2 py-1 text-xs font-medium" aria-pressed={soundEnabled}>{soundEnabled ? "Sound on" : "Sound off"}</button>
          </div>
          {unread > 0 ? <button type="button" disabled={markAll.isPending} onClick={() => markAll.mutate()} className="mt-2 text-xs font-semibold text-muted underline">{markAll.isPending ? "Marking…" : "Mark all read"}</button> : null}
          <div className="mt-2 max-h-[min(60vh,440px)] space-y-2 overflow-y-auto">
            {inbox.isPending ? <p className="py-4 text-sm text-muted">Loading notifications…</p> : null}
            {inbox.isError ? <div className="py-3 text-sm text-muted">Notifications unavailable. <button type="button" onClick={() => void inbox.refetch()} className="underline">Retry</button></div> : null}
            {!inbox.isPending && !inbox.isError && items.length === 0 ? <p className="py-4 text-sm text-muted">You’re all caught up.</p> : null}
            {items.slice(0, 30).map((item) => (
              <a key={item.id} href={safeTargetPath(item.target_path)} onClick={(event) => {
                if (!item.markable || item.read_at || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                event.preventDefault();
                void markRead.mutateAsync(item.id).catch(() => undefined).finally(() => { window.location.href = safeTargetPath(item.target_path); });
              }} className={`block rounded-lg border p-3 hover:border-accent ${!item.read_at || isActionNeeded(item) ? "border-accent/40 bg-accent-soft/40" : "border-line"}`}>
                <span className="flex items-start justify-between gap-2"><strong className="text-sm">{item.title}</strong><span className="shrink-0 text-[11px] text-muted">{formatNotificationTime(item.created_at)}</span></span>
                {item.message ? <span className="mt-1 block text-xs text-muted">{item.message}</span> : null}
              </a>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

export function BrandMark({ className }: { className?: string }) {
  return <Link to="/" className={cn("bridge-brandmark inline-flex shrink-0 items-center px-1 py-0.5", className)} aria-label="Crayons Bridge home"><span className="bridge-brandmark__stage"><img src="/logo/crayons-bridge-logo-3d.png" alt="Crayons Bridge" width="168" height="48" className="bridge-logo block h-10 w-auto max-w-[148px] object-contain sm:h-[48px] sm:max-w-[180px]" fetchPriority="high" /><span className="bridge-brandmark__sheen" aria-hidden="true" /></span></Link>;
}

export function BridgeShell({ actor, title, children }: { actor: BridgeActor; title: string; children: ReactNode }) {
  const navigation = navigationFor(actor);
  return (
    <div className="min-h-screen bg-bg text-fg">
      <header className="sticky top-0 z-50 border-b border-line bg-surface/88 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1440px] items-center gap-3 px-4 py-2.5 sm:gap-5 sm:px-6 lg:px-8">
          <BrandMark />
          <nav aria-label="Primary navigation" className="hidden flex-1 items-center gap-1 md:flex">{navigation.map((item) => <NavLink key={item.to} item={item} />)}</nav>
          <a href="https://crayonsloop.in/" target="_blank" rel="noreferrer" className="hidden text-sm font-semibold text-muted transition hover:text-fg lg:inline">Open Crayons Loop ↗</a>
          <div className="ml-auto flex items-center gap-3">
            {actor.internalRole ? <span className="hidden rounded-full border border-brand-cyan/40 bg-brand-sky px-3 py-1 text-xs font-semibold text-brand-deep sm:inline">{actor.internalRole.replaceAll("_", " ")}</span> : null}
            <NotificationBell actor={actor} />
            <UserButton />
          </div>
        </div>
        <nav aria-label="Mobile primary navigation" className="flex gap-1 overflow-x-auto border-t border-line px-4 py-2 md:hidden">{navigation.map((item) => <NavLink key={item.to} item={item} />)}</nav>
      </header>
      <main className="bridge-page mx-auto w-full min-w-0 max-w-[1440px] px-4 py-5 sm:px-6 lg:px-8">
        <div className="mb-5 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between"><div><p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-accent">Crayons Bridge</p><h1 className="mt-1 font-display text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1></div><p className="text-xs text-muted">{actor.organizationName || actor.displayName}</p></div>
        {children}
      </main>
    </div>
  );
}
