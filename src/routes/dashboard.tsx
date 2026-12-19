import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { NotificationsPanel } from "@/components/bridge/notifications-panel";

export const Route = createFileRoute("/dashboard")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: Dashboard,
});

function Dashboard() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => (
        <BridgeShell actor={actor} title="Super Admin dashboard">
          <div className="mx-auto max-w-6xl">
            <NotificationsPanel actor={actor} />
            <section aria-label="Super Admin navigation" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Command to="/admin" title="Dashboard" description="Admin overview and controls." />
              <Command to="/internal" title="Users & Organizations" description="People, roles and organization operations." />
              <Command to="/workspace" title="Titles" description="Open the canonical title workspace." />
              <Command to="/internal" title="Operations" description="Operational queues and audit activity." />
              <Command to="/admin/workstations" title="QC & Legal" description="Open authorized review workstations." />
              <Command to="/cms?tab=licensing" title="Rights & Licensing" description="Open licensing controls." />
              <Command to="/cms?tab=publishing" title="Distribution" description="Open publication controls." />
              <Command to="/deliveries" title="Deliveries" description="Review delivery operations." />
              <Command to="/admin-cms" title="Settings & Website" description="Manage available administrative settings." />
            </section>
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function Command({ to, title, description }: { to: string; title: string; description: string }) {
  return (
    <Link to={to as any} className="min-h-28 rounded-xl border border-line bg-surface p-4 transition hover:border-accent">
      <strong>{title}</strong><p className="mt-1 text-sm text-muted">{description}</p>
    </Link>
  );
}
