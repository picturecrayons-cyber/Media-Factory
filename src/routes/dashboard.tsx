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
            <section aria-label="Super Admin commands" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Command to="/admin" title="Do next →" description="One queue: what needs you first." />
              <Command to="/admin/licensing" title="Legal approve →" description="Agreements and rights decisions." />
              <Command to="/admin/publishing" title="Publish to Loop →" description="Release gates and publish." />
              <Command to="/admin/channels" title="Route films →" description="Loop, Buyers, Investors, enquiries." />
              <Command to="/admin/invitations" title="Invite & map →" description="People, buyers, investors, viewers." />
              <Command to="/admin/titles" title="Open a film →" description="Every title, one workspace each." />
              <Command to="/admin/users" title="Users & paid →" description="Accounts, access, paid plans." />
              <Command to="/deliveries" title="Deliveries →" description="Delivery status." />
              <Command to="/admin/database" title="Database →" description="Updates apply automatically." />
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
