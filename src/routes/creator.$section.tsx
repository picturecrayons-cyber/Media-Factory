import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { WorkspaceNavigation } from "@/components/bridge/workspace-navigation";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { listTitles } from "@/lib/bridge/titles";

export const Route = createFileRoute("/creator/$section")({ component: CreatorSectionRoute });

const PAGES: Record<string, { title: string; description: string }> = {
  "my-titles": { title: "My Titles", description: "Only finished-film records returned for your authenticated Creator account are shown here." },
  "add-title": { title: "Add New Title", description: "Finished-film submissions and Story & Concept submissions are separate workflows." },
  "story-concept": { title: "Story & Concept", description: "Track your separate story and concept curation submissions. These are not finished-film title records." },
  "metadata-credits": { title: "Metadata & Credits", description: "Open one of your own title workspaces to review the metadata and credits currently enabled for your account." },
  "rights-ownership": { title: "Rights & Ownership", description: "Provide ownership and authorization evidence through your title workspace. Internal Legal notes and decisions are not exposed here." },
  "my-assets": { title: "My Assets", description: "Open a title-scoped secure workspace to manage uploads, file versions and verified asset details." },
  "review-corrections": { title: "Review & Corrections", description: "Track available review status and creator-visible correction feedback. Creator accounts cannot approve QC or Legal decisions." },
  "delivery-status": { title: "Delivery Status", description: "Delivery appears only after the required Bridge authorization. Upload or submission alone never publishes to Loop." },
  "statements": { title: "Statements", description: "Creator earnings and downloadable statements require verified creator-payable ledger and reconciliation data." },
};

function CreatorSectionRoute() {
  const { section } = Route.useParams();
  return <RequireBridge allow="creator">{(actor) => <BridgeShell actor={actor} title="Creator Workspace">
    <CreatorSection section={section} actor={actor} />
  </BridgeShell>}</RequireBridge>;
}

function CreatorSection({ section, actor }: { section: string; actor: { userId: string; organizationId?: string | null } }) {
  const page = PAGES[section];
  const titlesQ = useQuery({
    queryKey: ["bridge-titles", actor.userId, actor.organizationId],
    queryFn: () => listTitles(),
    retry: 1,
  });
  const titles = titlesQ.data?.titles ?? [];
  if (!page && section !== "account-access") return <p role="alert">Creator page not found.</p>;

  return <div className="mx-auto grid max-w-7xl gap-5 pb-12 lg:grid-cols-[230px_minmax(0,1fr)]">
    <WorkspaceNavigation mode="creator" active={section} />
    <main className="min-w-0 space-y-5">
      <header className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Crayons Bridge · Creator Desk</p>
        <h1 className="font-display text-3xl font-semibold">{section === "account-access" ? "Account & Access" : page?.title}</h1>
        <p className="text-sm text-muted">{section === "account-access" ? "Manage your profile, login and account security." : page?.description}</p>
      </header>

      {section === "add-title" ? <div className="grid gap-3 sm:grid-cols-2">
        <ActionLink href="/submit-film" title="Submit a finished film" detail="Create your film title record and provide metadata and assets for Bridge review." />
        <ActionLink href="/submit-concept" title="Submit a Story or Concept" detail="Separate paid curation workflow · ₹1,499 + applicable GST." />
      </div> : null}

      {section === "story-concept" ? <MyStoryConcepts /> : null}

      {section === "statements" ? <div className="rounded-xl border border-line bg-surface p-5">
        <p className="font-semibold">Creator statements are not connected</p>
        <p className="mt-1 text-sm text-muted">No earnings, commissions or deductions are estimated. Statements will appear only when verified creator-payable ledger and reconciliation data are available.</p>
        <p className="mt-3 text-xs font-semibold uppercase tracking-wider text-muted">NOT VERIFIED · No statement feed connected</p>
      </div> : null}

      {section === "account-access" ? <ActionLink href="/account" title="Open Account & Access" detail="Profile, organization and account security settings." /> : null}

      {["my-titles", "metadata-credits", "rights-ownership", "my-assets", "review-corrections", "delivery-status"].includes(section) ? (
        titlesQ.isPending ? <p role="status" className="rounded-xl border border-line p-4 text-sm text-muted">Loading your authorized title records…</p> :
        titlesQ.isError ? <p role="alert" className="rounded-xl border border-line p-4 text-sm">Your title records could not be loaded. No records are assumed.</p> :
        titles.length ? <div className="divide-y divide-line rounded-xl border border-line bg-surface">
          {titles.map((title) => <a key={title.id} href={`/title/${title.id}`} className="flex flex-wrap items-center justify-between gap-3 p-4 hover:bg-elevated">
            <span><span className="block font-semibold">{title.name}</span><span className="mt-1 block text-xs text-muted">{title.language} · {title.year ?? "Year not supplied"}</span></span>
            <span className="text-right text-xs font-semibold text-muted">{title.status.replaceAll("_", " ")}<span className="mt-1 block text-accent">Open title workspace →</span></span>
          </a>)}
        </div> : <div className="rounded-xl border border-line bg-surface p-5"><p className="font-semibold">No title records available</p><p className="mt-1 text-sm text-muted">Only records authorized for this Creator account can appear here.</p></div>
      ) : null}
    </main>
  </div>;
}

function ActionLink({ href, title, detail }: { href: string; title: string; detail: string }) {
  return <a href={href} className="rounded-xl border border-line bg-surface p-5 transition hover:border-accent">
    <h2 className="font-semibold">{title}</h2><p className="mt-1 text-sm text-muted">{detail}</p><span className="mt-3 inline-block text-sm font-semibold text-accent">Open →</span>
  </a>;
}
