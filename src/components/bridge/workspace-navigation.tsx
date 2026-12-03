type WorkspaceMode = "creator" | "studio";

const ITEMS = [
  { key: "overview", label: "Overview", creator: "/creator", studio: "#studio-overview" },
  { key: "my-titles", label: "My Titles", creator: "/creator/my-titles", studio: "#studio-titles" },
  { key: "add-title", label: "Add New Title", creator: "/creator/add-title", studio: "/submit-film" },
  { key: "metadata-credits", label: "Metadata & Credits", creator: "/creator/metadata-credits", studio: "#studio-titles" },
  { key: "rights-ownership", label: "Rights & Ownership", creator: "/creator/rights-ownership", studio: "#studio-titles" },
  { key: "my-assets", label: "My Assets", creator: "/creator/my-assets", studio: "#studio-workflow" },
  { key: "review-corrections", label: "Review & Corrections", creator: "/creator/review-corrections", studio: "/deliveries" },
  { key: "delivery-status", label: "Delivery Status", creator: "/creator/delivery-status", studio: "/deliveries" },
  { key: "statements", label: "Statements", creator: "/creator/statements", studio: "#studio-business" },
  { key: "story-concept", label: "Story & Concept", creator: "/creator/story-concept", studio: "#studio-concepts" },
  { key: "account-access", label: "Account & Access", creator: "/account", studio: "/account" },
] as const;

export function WorkspaceNavigation({ mode, active }: { mode: WorkspaceMode; active?: string }) {
  return (
    <nav aria-label={mode === "creator" ? "Creator workspace" : "Studio workspace"} className="rounded-2xl border border-line bg-surface p-2">
      <div className="flex gap-1 overflow-x-auto lg:flex-col" role="list">
        {ITEMS.map((item) => {
          const href = item[mode];
          const selected = mode === "creator" && active === item.key;
          return (
            <a
              key={item.label}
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
