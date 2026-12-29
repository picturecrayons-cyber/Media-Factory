import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { UserButton } from "@/lib/auth/gates";
import { getRoleNotifications } from "@/lib/bridge/notifications";
import { isActionNeeded, unreadCount } from "@/lib/bridge/notification-feed";
import type { BridgeActor } from "@/lib/bridge/session";
import { cn } from "@/lib/cn";
import { LayoutDashboard, Film, Lightbulb, HardDrive, Handshake, UserRound, ClipboardList, ShieldCheck, Tv, BriefcaseBusiness, type LucideIcon } from "lucide-react";

type NavItem = { to: string; label: string; icon: LucideIcon };

const navIcons: Record<string, LucideIcon> = {
  Overview: LayoutDashboard, Sales: LayoutDashboard, Desk: ClipboardList, "Do next": ClipboardList,
  "Submit Finished Film": Film, "Submit Story / Concept": Lightbulb, "Studio Storage": HardDrive, "My Storage": HardDrive,
  "Deal Deliveries": Handshake, Deliveries: Handshake, Account: UserRound, Licensing: ShieldCheck,
  Publishing: Film, Channels: Tv, "Loop Business": BriefcaseBusiness,
};

function navigationFor(actor: BridgeActor): NavItem[] {
  if (actor.internalRole === "super_admin") return [
    { to: "/dashboard", label: "Sales", icon: LayoutDashboard },
    { to: "/admin", label: "Do next", icon: ClipboardList },
    { to: "/admin/licensing", label: "Licensing", icon: ShieldCheck },
    { to: "/admin/publishing", label: "Publishing", icon: Film },
    { to: "/admin/channels", label: "Channels", icon: Tv },
    { to: "/admin/loop-business", label: "Loop Business", icon: BriefcaseBusiness },
  ];
  if (actor.internalRole) return [
    { to: "/internal", label: "Desk", icon: ClipboardList },
    { to: "/deliveries", label: "Deliveries", icon: Handshake },
    { to: "/account", label: "Account", icon: UserRound },
  ];
  if (actor.accountType === "studio") return [
    { to: "/studio", label: "Overview", icon: LayoutDashboard },
    { to: "/submit-film", label: "Submit Finished Film", icon: Film },
    { to: "/submit-concept", label: "Submit Story / Concept", icon: Lightbulb },
    { to: "/media-storage", label: "Studio Storage", icon: HardDrive },
    { to: "/deliveries", label: "Deal Deliveries", icon: Handshake },
    { to: "/account", label: "Account", icon: UserRound },
  ];
  if (actor.accountType === "independent_creator") return [
    { to: "/creator", label: "Overview", icon: LayoutDashboard },
    { to: "/submit-film", label: "Submit Finished Film", icon: Film },
    { to: "/submit-concept", label: "Submit Story / Concept", icon: Lightbulb },
    { to: "/media-storage", label: "My Storage", icon: HardDrive },
    { to: "/deliveries", label: "Deal Deliveries", icon: Handshake },
    { to: "/account", label: "Account", icon: UserRound },
  ];
  const home = actor.accountType === "buyer" ? "/buyer" : "/investor";
  return [
    { to: home, label: "Overview", icon: LayoutDashboard },
    { to: "/deliveries", label: "Deliveries", icon: Handshake },
    { to: "/account", label: "Account", icon: UserRound },
  ];
}

function NavLink({ item }: { item: NavItem }) {
  return (
    <Link to={item.to} className="bridge-nav-item inline-flex items-center gap-2 whitespace-nowrap rounded-md px-3 py-2 text-sm"
      activeProps={{ className: "bridge-nav-item bridge-nav-active inline-flex items-center gap-2 whitespace-nowrap rounded-md px-3 py-2 text-sm" }}>
      <item.icon size={16} aria-hidden="true" />
      {item.label}
    </Link>
  );
}

// Role-aware badge: unread count for creator / cinema-owner accounts,
// pending-action count for internal roles. Links to the notifications
// panel at the top of the signed-in role's dashboard home.
function NotificationBell({ actor, home }: { actor: BridgeActor; home: string }) {
  // Every signed-in role has an inbox now: creators/studios/owners,
  // buyers and investors (channel access + enquiry decisions), internal.
  const enabled = true;
  const inbox = useQuery({
    queryKey: ["bridge-role-notifications", actor.userId],
    queryFn: () => getRoleNotifications(),
    enabled,
  });
  if (!enabled) return null;
  const items = inbox.data?.notifications ?? [];
  const actionCount = items.filter((item) => isActionNeeded(item)).length;
  const unread = actor.internalRole
    ? actionCount
    : actionCount > 0 ? actionCount : unreadCount(items.filter((item) => item.markable));
  const badgeLabel = actionCount > 0 ? `Notifications, ${unread} action needed` : `Notifications, ${unread} unread`;
  return (
    <a
      href={`${home}#notifications`}
      aria-label={unread > 0 ? badgeLabel : "Notifications"}
      className="relative inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line text-muted transition hover:border-accent hover:text-fg"
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
        <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      </svg>
      {unread > 0 ? (
        <span className="bridge-badge-pop absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1 text-[11px] font-semibold text-accent-fg">
          {unread > 9 ? "9+" : unread}
        </span>
      ) : null}
    </a>
  );
}

export function BrandMark({ className }: { className?: string }) {
  return (
    <Link to="/" className={cn("bridge-brandmark inline-flex shrink-0 items-center px-1 py-0.5", className)} aria-label="Crayons Bridge home">
      <span className="bridge-brandmark__stage">
        <img src="/logo/crayons-bridge-logo-3d.png" alt="Crayons Bridge" width="168" height="48"
          className="bridge-logo block h-10 w-auto max-w-[148px] object-contain sm:h-[48px] sm:max-w-[180px]" fetchPriority="high" />
        <span className="bridge-brandmark__sheen" aria-hidden="true" />
      </span>
    </Link>
  );
}

export function BridgeShell({ actor, title, children }: { actor: BridgeActor; title: string; children: ReactNode }) {
  const navigation = navigationFor(actor);
  return (
    <div className="min-h-screen bg-bg text-fg">
      <header className="sticky top-0 z-50 border-b border-line bg-surface/88 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1440px] items-center gap-3 px-4 py-2.5 sm:gap-5 sm:px-6 lg:px-8">
          <BrandMark />
          <nav aria-label="Primary navigation" className="hidden flex-1 items-center gap-1 md:flex">
            {navigation.map((item) => <NavLink key={item.to} item={item} />)}
          </nav>
          <a href="https://crayonsloop.in/" target="_blank" rel="noreferrer" className="hidden text-sm font-semibold text-muted transition hover:text-fg lg:inline">Open Crayons Loop ↗</a>
          <div className="ml-auto flex items-center gap-3">
            {actor.internalRole ? <span className="hidden rounded-full border border-brand-cyan/40 bg-brand-sky px-3 py-1 text-xs font-semibold text-brand-deep sm:inline">{actor.internalRole.replaceAll("_", " ")}</span> : null}
            <NotificationBell actor={actor} home={navigation[0].to} />
            <UserButton />
          </div>
        </div>
        <nav aria-label="Mobile primary navigation" className="flex gap-1 overflow-x-auto border-t border-line px-4 py-2 md:hidden">
          {navigation.map((item) => <NavLink key={item.to} item={item} />)}
        </nav>
      </header>
      <main className="bridge-page mx-auto w-full min-w-0 max-w-[1440px] px-4 py-5 sm:px-6 lg:px-8">
        <div className="mb-5 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div><p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-accent">Crayons Bridge</p><h1 className="mt-1 font-display text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1></div>
          <p className="text-xs text-muted">{actor.organizationName || actor.displayName}</p>
        </div>
        {children}
      </main>
    </div>
  );
}
