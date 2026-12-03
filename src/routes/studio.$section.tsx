import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { WorkspaceNavigation } from "@/components/bridge/workspace-navigation";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { StudioMemberDesk } from "@/components/bridge/studio-member-desk";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";
import { DeliveryList, VendorJobs } from "@/routes/deliveries";
import type { Actor } from "@/lib/bridge/rbac";

export const Route = createFileRoute("/studio/$section")({ component: StudioSectionRoute });

const PAGES: Record<string, { title: string; description: string }> = {
  titles: { title: "Studio Titles", description: "Open canonical title records available to your authenticated studio account." },
  submissions: { title: "Submissions", description: "Choose the correct intake path. Finished films and Story / Concept submissions remain separate." },
  members: { title: "Members & Roles", description: "Review the studio member roster and current access. Membership changes remain restricted unless explicitly enabled." },
  dit: { title: "Studio DIT", description: "Register source-card manifests, compare Primary and Recovery evidence, and record authorized operator sign-off." },
  deliveries: { title: "Deliveries", description: "Manage vendor requests and review title delivery workspaces. Payment alone never approves a deliverable." },
};

function StudioSectionRoute() {
  const { section } = Route.useParams();
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio dashboard" workspace="studio">
          <StudioSection section={section} actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function StudioSection({ section, actor }: { section: string; actor: Actor }) {
  const page = PAGES[section];
  if (!page) return <main role="alert" className="rounded-xl border border-line p-5">Studio page not found.</main>;

  return (
    <div className="mx-auto grid max-w-7xl gap-5 pb-12 lg:grid-cols-[230px_minmax(0,1fr)]">
      <WorkspaceNavigation mode="studio" active={section === "titles" ? "my-titles" : section === "submissions" ? "add-title" : section === "members" ? "members" : section === "dit" ? "dit" : "delivery-status"} />
      <main className="min-w-0 space-y-5">
        <header className="space-y-2 rounded-xl border border-line bg-surface p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Crayons Bridge · Studio Desk</p>
          <h1 className="font-display text-3xl font-semibold">{page.title}</h1>
          <p className="text-sm text-muted">{page.description}</p>
        </header>

        {section === "titles" ? <section className="rounded-xl border border-line bg-surface p-5">
          <TitleList empty="No title records are currently returned for this studio account." />
        </section> : null}

        {section === "submissions" ? <section className="space-y-4 rounded-xl border border-line bg-surface p-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <Link to="/submit-film" className="rounded-xl border border-line p-4 hover:border-accent">
              <h2 className="font-semibold">New Finished Film</h2>
              <p className="mt-1 text-sm text-muted">Create a finished-film title record for Bridge review.</p>
            </Link>
            <Link to="/submit-concept" className="rounded-xl border border-line p-4 hover:border-accent">
              <h2 className="font-semibold">Story / Concept</h2>
              <p className="mt-1 text-sm text-muted">Submit a concept through its separate curation workflow.</p>
            </Link>
          </div>
          <div className="border-t border-line pt-4">
            <h2 className="font-semibold">Existing Story / Concept submissions</h2>
            <MyStoryConcepts />
          </div>
        </section> : null}

        {section === "members" ? <section className="rounded-xl border border-line bg-surface p-5">
          <StudioMemberDesk actor={actor} />
        </section> : null}

        {section === "dit" ? <section className="rounded-xl border border-line bg-surface p-5">
          <DitAgentDesk actor={actor} />
        </section> : null}

        {section === "deliveries" ? <>
          <VendorJobs actor={actor} />
          <DeliveryList />
        </> : null}
      </main>
    </div>
  );
}
