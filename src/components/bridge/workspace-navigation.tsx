type WorkspaceMode = "creator" | "studio";

const ITEMS = [
  { key: "overview", label: "Overview", creator: "/creator", studio: "/studio" },
  { key: "my-titles", label: "My Titles", creator: "/creator/my-titles", studio: "/studio/titles" },
  { key: "add-title", label: "Add New Title", creator: "/creator/add-title", studio: "/studio/submissions" },
  { key: "metadata-credits", label: "Metadata & Credits", creator: "/creator/metadata-credits", studio: "/studio/titles" },
  { key: "rights-ownership", label: "Rights & Ownership", creator: "/creator/rights-ownership", studio: "/studio/titles" },
  { key: "my-assets", label: "My Assets", creator: "/creator/my-assets", studio: "/studio/titles" },
  { key: "review-corrections", label: "Review & Corrections", creator: "/creator/review-corrections", studio: "/studio/deliveries" },
  { key: "delivery-status", label: "Delivery Status", creator: "/creator/delivery-status", studio: "/studio/deliveries" },
  { key: "statements", label: "Statements", creator: "/creator/statements", studio: "/studio/deliveries" },
  { key: "story-concept", label: "Story & Concept", creator: "/creator/story-concept", studio: "/studio/submissions" },
  { key: "members", label: "Members & Roles", creator: "/creator/account-access", studio: "/studio/members" },
  { key: "dit", label: "Studio DIT", creator: "/creator/delivery-status", studio: "/studio/dit" },
  { key: "account-access", label: "Account & Access", creator: "/account", studio: "/account" },
] as const;

export function WorkspaceNavigation({ mode, active }: { mode: WorkspaceMode; active?: string }) {
  const items = mode === "creator"
    ? ITEMS.filter((item) => !["members", "dit"].includes(item.key))
    : ITEMS.filter((item) => ["overview", "my-titles", "add-title", "members", "dit", "delivery-status", "account-access"].includes(item.key));

  return (
    <nav aria-label={mode === "creator" ? "Creator workspace" : "Studio workspace"} className="rounded-2xl border border-line bg-surface p-2">
      <div className="flex gap-1 overflow-x-auto lg:flex-col" role="list">
        {items.map((item) => {
          const href = item[mode];
          const selected = active === item.key || (mode === "studio" && active === "deliveries" && item.key === "delivery-status");
          return (
            <a
              key={item.key}
              href={href}
              aria-current={selected ? "page" : undefined}
              className={`shrink-0 rounded-xl px-3 py-2 text-sm font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${selected ? "bg-elevated text-fg" : "text-muted hover:bg-elevated hover:text-fg"}`}
            >
              {item.label}
            </a>
          );
        })}
      </div>
    </nav>
  );
}
