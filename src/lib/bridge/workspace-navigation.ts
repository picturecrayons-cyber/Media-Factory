import type { AccountType, InternalRole } from "./types.ts";

export type NavItem = { to: string; label: string };
export type WorkspaceNavigationActor = {
  accountType: AccountType;
  internalRole: InternalRole | null;
};

export function navigationFor(actor: WorkspaceNavigationActor): NavItem[] {
  if (actor.internalRole) {
    const items: NavItem[] = [
      { to: "/internal", label: "Operations" },
      { to: "/workspace", label: "Titles" },
    ];
    if (actor.internalRole === "admin" || actor.internalRole === "super_admin") {
      items.push({ to: "/admin", label: "Admin" }, { to: "/admin-cms", label: "Website CMS" });
    }
    if (actor.internalRole === "super_admin") {
      items.unshift({ to: "/dashboard", label: "Founder Centre" });
      items.push({ to: "/cms", label: "Loop Gateway" });
    }
    return [...items, { to: "/account", label: "Account" }];
  }

  const accountNavigation: Record<AccountType, NavItem[]> = {
    independent_creator: [
      { to: "/creator", label: "Creator Home" },
      { to: "/workspace", label: "My Titles" },
      { to: "/deliveries", label: "Updates & Deliveries" },
    ],
    studio: [{ to: "/studio", label: "Production & DIT" }],
    buyer: [{ to: "/buyer", label: "Buyer Desk" }],
    investor: [{ to: "/investor", label: "Portfolio" }],
  };
  return [...accountNavigation[actor.accountType], { to: "/account", label: "Account" }];
}
