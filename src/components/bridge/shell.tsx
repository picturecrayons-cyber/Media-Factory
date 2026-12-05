import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useState } from "react";
import { UserButton } from "@/lib/auth/gates";
import type { BridgeActor } from "@/lib/bridge/session";
import { cn } from "@/lib/cn";

type NavItem = { to: string; label: string; section?: string };

function navigationFor(actor: BridgeActor): NavItem[] {
  if (actor.internalRole) {
    const items: NavItem[] = [
      { to: "/internal", label: "Operations" },
      { to: "/workspace", label: "Title catalogue" },
      { to: "/deliveries", label: "Deliveries" },
    ];
    if (actor.internalRole === "admin" || actor.internalRole === "super_admin") {
      items.push(
        { to: "/admin", label: "Control centre" },
        { to: "/admin/workstations", label: "Submissions & reviews" },
        { to: "/admin-cms", label: "Website CMS" },
      );
    }
    if (actor.internalRole === "super_admin") {
      items.unshift({ to: "/dashboard", label: "Founder overview" });
      items.push({ to: "/cms", label: "Loop publishing" });
    }
    return [...items, { to: "/account", label: "Account" }];
  }

  const accountNavigation: Record<BridgeActor["accountType"], NavItem[]> = {
    independent_creator: [
      { to: "/creator#overview", label: "Overview" },
      { to: "/creator#my-titles", label: "My titles" },
      { to: "/creator#add-title", label: "New submission" },
      { to: "/creator#rights", label: "Rights & ownership" },
      { to: "/creator#assets", label: "My assets" },
      { to: "/creator#delivery", label: "Deliveries" },
    ],
    studio: [
      { to: "/studio", label: "Overview" },
      { to: "/studio#studio-titles", label: "Studio titles" },
      { to: "/submit-film", label: "New finished film" },
      { to: "/submit-concept", label: "Story / concept" },
      { to: "/studio#studio-operations", label: "Production & DIT" },
      { to: "/studio#studio-dit", label: "DIT ingest" },
      { to: "/studio#studio-members", label: "Members & roles" },
      { to: "/deliveries", label: "Deliveries" },
    ],
    buyer: [
      { to: "/buyer", label: "Buyer desk" },
      { to: "/deliveries", label: "Deliveries" },
    ],
    investor: [
      { to: "/investor", label: "Portfolio" },
    ],
  };

  return [...accountNavigation[actor.accountType], { to: "/account", label: "Account" }];
}

function NavLink({ item, onNavigate }: { item: NavItem; onNavigate?: () => void }) {
  return (
    <Link
      to={item.to as any}
      onClick={onNavigate}
      className="bridge-nav-item flex min-h-10 items-center rounded-lg px-3 py-2 text-sm whitespace-nowrap"
      activeProps={{ className: "bridge-nav-item bridge-nav-active flex min-h-10 items-center rounded-lg px-3 py-2 text-sm whitespace-nowrap" }}
    >
      {item.label}
    </Link>
  );
}

export function BrandMark({ className }: { className?: string }) {
  return (
    <Link
      to="/"
      className={cn("inline-flex items-center shrink-0", className)}
      aria-label="Crayons Bridge"
    >
      <svg viewBox="0 0 168 48" role="img" aria-label="Crayons Bridge" className="bridge-logo block h-[38px] w-auto">
        <text x="0" y="16" fill="#6f6f6f" fontFamily="ui-sans-serif, system-ui, sans-serif" fontSize="13" fontWeight="600" letterSpacing="0.5">crayons</text>
        <text x="0" y="40" fill="#007291" fontFamily="ui-sans-serif, system-ui, sans-serif" fontSize="26" fontWeight="700" letterSpacing="-0.5">bridge</text>
      </svg>
    </Link>
  );
}

export function BridgeShell({ actor, title, children }: { actor: BridgeActor; title: string; children: ReactNode }) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const items = navigationFor(actor);
  const roleLabel = actor.internalRole?.replaceAll("_", " ") ?? actor.accountType.replaceAll("_", " ");

  return (
    <div className="min-h-screen bg-bg text-fg">
      <header className="sticky top-0 z-50 border-b border-line bg-surface/95 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1600px] items-center gap-4 px-4 py-3 sm:px-6">
          <BrandMark />
          <div className="hidden min-w-0 md:block">
            <p className="truncate text-sm font-semibold">{title}</p>
            <p className="truncate text-[11px] capitalize text-muted">{actor.organizationName || actor.displayName} · {roleLabel}</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <a href="https://crayonsloop.in/" target="_blank" rel="noreferrer" className="hidden text-xs font-semibold text-muted transition hover:text-fg lg:inline">Open Crayons Loop ↗</a>
            <UserButton />
            <button
              type="button"
              className="inline-flex min-h-10 items-center rounded-lg border border-line px-3 text-sm font-semibold md:hidden"
              aria-expanded={mobileNavOpen}
              aria-controls="bridge-mobile-navigation"
              onClick={() => setMobileNavOpen((open) => !open)}
            >
              {mobileNavOpen ? "Close" : "Menu"}
            </button>
          </div>
        </div>
        {mobileNavOpen ? (
          <nav id="bridge-mobile-navigation" aria-label="Mobile workspace navigation" className="border-t border-line bg-surface px-3 py-3 md:hidden">
            <div className="grid grid-cols-2 gap-1">
              {items.map((item) => <NavLink key={item.to} item={item} onNavigate={() => setMobileNavOpen(false)} />)}
            </div>
          </nav>
        ) : null}
      </header>

      <div className="mx-auto flex max-w-[1600px] items-start">
        <aside className="sticky top-[65px] hidden h-[calc(100vh-65px)] w-60 shrink-0 overflow-y-auto border-r border-line bg-surface/55 px-3 py-5 md:block">
          <p className="px-3 pb-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">Workspace</p>
          <nav aria-label="Workspace navigation" className="space-y-1">
            {items.map((item) => <NavLink key={item.to} item={item} />)}
          </nav>
          <div className="mt-6 border-t border-line px-3 pt-4">
            <p className="text-[11px] leading-relaxed text-muted">Access is controlled by your verified account role and server permissions.</p>
          </div>
        </aside>
        <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 sm:py-7 lg:px-8">
          <div className="mb-5 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-accent">Crayons Bridge</p>
              <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
            </div>
            <p className="text-xs capitalize text-muted">{actor.organizationName || actor.displayName} · {roleLabel}</p>
          </div>
          {children}
        </main>
      </div>
    </div>
  );
}
