import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { getStoryConceptAccess } from "@/lib/bridge/story-concept-api";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { hierarchy } from "@/components/bridge/ia-clarity";
import { NotificationsPanel } from "@/components/bridge/notifications-panel";
import { FilmStatusCards } from "@/components/bridge/film-status-card";
import { MappedTitlesForMe } from "@/components/bridge/invitations-desk";
import { SellingHero } from "@/components/bridge/dashboard-selling";
import { RevenueCatalogue } from "@/components/bridge/revenue-catalogue";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { MyChannelStatus } from "@/components/bridge/my-channel-status";
import { listOwnChannelStatus } from "@/lib/bridge/channel-listings";
import { listTitles } from "@/lib/bridge/titles";
import type { BridgeActor } from "@/lib/bridge/session";

type CreatorView = "home" | "titles" | "submissions" | "services" | "licensing";

export const Route = createFileRoute("/creator")({
  validateSearch: (search: Record<string, unknown>): { view?: CreatorView } => ({
    view: (["home", "titles", "submissions", "services", "licensing"] as const).includes(search.view as CreatorView)
      ? (search.view as CreatorView)
      : "home",
  }),
  component: Creator,
});

function Creator() {
  return (
    <RequireBridge allow="creator">
      {(actor) => (
        <BridgeShell actor={actor} title="Creator dashboard">
          <CreatorHome actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function CreatorHome({ actor }: { actor: BridgeActor }) {
  const navigate = useNavigate();
  const { view = "home" } = Route.useSearch();
  const titlesQ = useQuery({
    queryKey: ["bridge-titles"],
    queryFn: () => listTitles(),
    staleTime: 30_000,
    retry: 1,
  });
  const storyAccessQ = useQuery({
    queryKey: ["story-concept-access"],
    queryFn: () => getStoryConceptAccess(),
    retry: 1,
    enabled: view === "services",
  });
  const titles = (titlesQ.data?.titles ?? []).filter((title) => !title.archivedAt);

  const go = (next: CreatorView) => void navigate({ to: "/creator", search: { view: next } });
  const pageTitle = view === "titles" ? "My Films" : view === "submissions" ? "My Submissions" : view === "services" ? "Services & submissions" : view === "licensing" ? "Licensing & Agreements" : "";

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <p className="text-sm text-muted">Welcome, {actor.displayName}</p>

      {view === "home" ? (
        <>
          <section aria-label="Your next step" className="rounded-2xl border border-line bg-surface p-4">
            <p className={hierarchy.label}>Your next step</p>
            <p className="mt-1 text-sm text-muted">
              Open My Films to see each film’s current status and any action assigned to you.
              If Bridge or Legal is reviewing a film, no action is required from you unless its
              workspace or a notification explicitly asks you to act.
            </p>
            <button type="button" onClick={() => go("titles")} className={`mt-3 ${hierarchy.primary}`}>
              Open My Films →
            </button>
          </section>

          <section aria-label="Your workspace" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <button type="button" onClick={() => go("titles")} className="rounded-2xl border border-line bg-surface p-4 text-left transition hover:border-accent">
              <span className="text-xs text-muted">My Films</span>
              <strong className="mt-1 block font-display text-2xl">{titlesQ.isPending ? "…" : titles.length}</strong>
              <span className="mt-1 block text-xs text-muted">Open film workspaces →</span>
            </button>
            <button type="button" onClick={() => go("titles")} className="rounded-2xl border border-line bg-surface p-4 text-left transition hover:border-accent">
              <span className="text-xs text-muted">Action required</span>
              <strong className="mt-1 block font-display text-2xl">{titlesQ.isPending ? "…" : "Check"}</strong>
              <span className="mt-1 block text-xs text-muted">Check your next steps →</span>
            </button>
            <button type="button" onClick={() => go("submissions")} className="rounded-2xl border border-line bg-surface p-4 text-left transition hover:border-accent">
              <span className="text-xs text-muted">Submissions</span>
              <strong className="mt-1 block font-display text-2xl">View</strong>
              <span className="mt-1 block text-xs text-muted">Films and concepts →</span>
            </button>
            <Link to="/deliveries" className="rounded-2xl border border-line bg-surface p-4 transition hover:border-accent">
              <span className="text-xs text-muted">Deliveries</span>
              <strong className="mt-1 block font-display text-2xl">View</strong>
              <span className="mt-1 block text-xs text-muted">Delivery updates →</span>
            </Link>
          </section>

          {titlesQ.isError ? <p role="alert" className="text-sm text-red-600">Film summary could not be loaded. Open My Films to retry.</p> : null}
          <NotificationsPanel actor={actor} />
          <FilmStatusCards />

          <section aria-label="Main navigation" className="space-y-3">
            <h2 className="font-display text-lg font-semibold">Your workspace</h2>
            <div className="grid gap-2 sm:grid-cols-2">
              <NavCard title="My Films" description="Open each film, upload files and follow its review." onClick={() => go("titles")} />
              <NavCard title="My Submissions" description="Review submitted films and story concepts." onClick={() => go("submissions")} />
              <NavCard title="Story / Concept & Services" description="Start a submission or explore production services." onClick={() => go("services")} />
              <NavCard title="Licensing & Agreements" description="Review your film agreements and see whether Owner or Bridge Legal must act." onClick={() => go("licensing")} />
              <Link to="/account" className="rounded-xl border border-line bg-surface p-4 transition hover:border-accent">
                <strong className="block text-sm">Account & Organisation</strong>
                <span className="mt-1 block text-xs text-muted">Profile, organisation and account details.</span>
              </Link>
            </div>
          </section>
          <MappedTitlesForMe heading="Titles mapped to your account" />
        </>
      ) : (
        <section className="space-y-4" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className={hierarchy.label}>Your workspace</p>
              <h1 className="font-display text-2xl font-semibold">{pageTitle}</h1>
            </div>
            <button type="button" onClick={() => go("home")} className={hierarchy.secondary}>← Dashboard</button>
          </div>

          {view === "titles" ? (
            <>
              <p className={hierarchy.caption}>Choose a film to open its dedicated workspace. The film page will show your next action.</p>
              <TitleList empty="No title records are currently available for this account." />
            </>
          ) : null}

          {view === "submissions" ? (
            <>
              <p className={hierarchy.caption}>Your submitted films and story concepts, with their current status.</p>
              <TitleList empty="No film submissions are currently available for this account." />
              <MyChannelStatus />
              <MyStoryConcepts />
            </>
          ) : null}

          {view === "licensing" ? <OwnerLicensingList /> : null}

          {view === "services" ? (
            <>
              <SellingHero story={storyAccessQ.data} storyLoading={storyAccessQ.isPending} storyError={storyAccessQ.isError} onStoryRetry={() => void storyAccessQ.refetch()} />
              <RevenueCatalogue audience="creator" />
            </>
          ) : null}
        </section>
      )}
    </div>
  );
}

function NavCard({ title, description, onClick }: { title: string; description: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="rounded-xl border border-line bg-surface p-4 text-left transition hover:border-accent">
      <strong className="block text-sm">{title}</strong>
      <span className="mt-1 block text-xs leading-5 text-muted">{description}</span>
    </button>
  );
}

function OwnerLicensingList() {
  const titlesQ = useQuery({ queryKey: ["bridge-titles"], queryFn: () => listTitles(), staleTime: 30_000, retry: 1 });
  const channelQ = useQuery({ queryKey: ["own-channel-status"], queryFn: () => listOwnChannelStatus(), retry: 1 });
  const channelById = new Map((channelQ.data?.available ? channelQ.data.titles : []).map((title) => [title.titleId, title]));
  const titles = (titlesQ.data?.titles ?? []).filter((title) => !title.archivedAt);
  if (titlesQ.isPending || channelQ.isPending) return <p className={hierarchy.caption}>Loading agreements…</p>;
  if (titlesQ.isError || channelQ.isError) return <p role="alert" className="text-sm text-red-600">Licensing status could not be loaded. Retry from My Films.</p>;
  if (!titles.length) return <p className={hierarchy.caption}>No films are currently available for licensing review.</p>;
  return (
    <div className="divide-y divide-line rounded-xl border border-line">
      {titles.map((title) => {
        const status = channelById.get(title.id)?.ownerLicenseStatus ?? null;
        const label = status === "PENDING_OWNER_ACCEPTANCE" ? "Waiting for your acceptance"
          : status === "OWNER_ACCEPTED" ? "Bridge Legal review"
          : status === "APPROVED" || status === "AUTHORIZED" ? "Approved"
          : status === "SUSPENDED" ? "Suspended"
          : "No active agreement status";
        return (
          <div key={title.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="font-semibold">{title.name}</p>
              <p className="text-xs text-muted">{label}</p>
            </div>
            <Link to="/title/$id" params={{ id: title.id }} search={{ stage: "Business" }} className={hierarchy.secondary}>
              View agreement →
            </Link>
          </div>
        );
      })}
    </div>
  );
}
