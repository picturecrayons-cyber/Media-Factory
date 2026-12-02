import type { ReactNode } from "react";

type WorkspaceMode = "creator" | "studio";

const ITEMS = [
  { label: "Overview", creator: "#creator-overview", studio: "#studio-overview" },
  { label: "My Titles", creator: "/workspace", studio: "#studio-titles" },
  { label: "Add New Title", creator: "/submit-film", studio: "/submit-film" },
  { label: "Metadata & Credits", creator: "/workspace", studio: "#studio-titles" },
  { label: "Rights & Ownership", creator: "/workspace", studio: "#studio-titles" },
  { label: "My Assets & Uploads", creator: "/workspace", studio: "#studio-workflow" },
  { label: "Review & Corrections", creator: "/deliveries", studio: "/deliveries" },
  { label: "Delivery Status", creator: "/deliveries", studio: "/deliveries" },
  { label: "Statements", creator: "#creator-business", studio: "#studio-business" },
  { label: "My Story / Concept Submissions", creator: "#creator-concepts", studio: "#studio-concepts" },
] as const;

export function WorkspaceNavigation({ mode }: { mode: WorkspaceMode }) {
  return (
    <nav aria-label={mode === "creator" ? "Creator workspace" : "Studio workspace"} className="rounded-2xl border border-line bg-surface p-2">
      <div className="flex gap-1 overflow-x-auto" role="list">
        {ITEMS.map((item) => {
          const href = item[mode];
          return (
            <a
              key={item.label}
              href={href}
              className="shrink-0 rounded-xl px-3 py-2 text-sm font-medium text-muted transition hover:bg-elevated hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            >
              {item.label}
            </a>
          );
        })}
      </div>
    </nav>
  );
}
