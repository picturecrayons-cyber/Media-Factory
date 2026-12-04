import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { StatusChip } from "@/components/bridge/status-rail";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { NewSubmissionPanel } from "@/components/bridge/new-submission-panel";
import { TitleAssetGallery } from "@/components/bridge/title-asset-gallery";
import { ProductsServicesCatalogue } from "@/components/bridge/products-services-catalogue";
import { ServiceCentre } from "@/components/bridge/service-centre";
import { CreatorDocumentVault } from "@/components/bridge/creator-document-vault";
import { CreatorOwnershipLegalSubmission } from "@/components/bridge/creator-ownership-legal-submission";
import { listTitles } from "@/lib/bridge/titles";

export const Route = createFileRoute("/creator")({ component: Creator });

const LIVE = new Set(["LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"]);
const IN_PROGRESS = new Set(["UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW"]);

const SECTIONS = [
  ["Home", "#overview"],
  ["My Films", "#my-titles"],
  ["Film Workspace", "#film-workspace"],
  ["Services", "#creator-services"],
  ["Finance", "#statements"],
] as const;

function Creator() {
  return (
    <RequireBridge allow="creator">
      {(actor) => (
        <BridgeShell actor={actor} title="Creator workspace">
          <CreatorDashboard actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function CreatorDashboard({
  actor,
}: {
  actor: { userId: string; organizationId?: string | null };
}) {
  const titlesQ = useQuery({
    queryKey: ["bridge-titles", actor.userId, actor.organizationId],
    queryFn: () => listTitles(),
    retry: 1,
  });
  const titles = titlesQ.data?.titles ?? [];
  const inProgress = titles.filter((title) => IN_PROGRESS.has(title.status));
  const licensingReady = titles.filter((title) => title.status === "LICENSING_READY");
  const live = titles.filter((title) => LIVE.has(title.status));
  const recent = [...titles]
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, 5);

  return (
    <div className="mx-auto max-w-7xl space-y-7 px-1 pb-16">
      <header
        id="overview"
        className="relative overflow-hidden rounded-2xl border border-line bg-surface p-6 sm:p-8"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 w-1/3 bg-gradient-to-l from-accent/10 to-transparent"
        />
        <div className="relative flex flex-wrap items-end justify-between gap-5">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">
              Crayons Bridge · Creator Desk
            </p>
            <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
              Your films. Your rights. Your workspace.
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-muted sm:text-base">
              Manage your own submissions from first details and secure assets through review,
              rights clearance and authorized delivery.
            </p>
          </div>
          <Link
            to="/account"
            className="inline-flex min-h-10 items-center rounded-full border border-line-strong px-4 py-2 text-sm font-semibold transition hover:border-accent"
          >
            Account & access <span aria-hidden="true" className="ml-2">↗</span>
          </Link>
        </div>
        <div className="relative mt-6 flex flex-wrap items-center gap-3">
          <a href="#my-titles" className="inline-flex min-h-10 items-center rounded-full bg-accent px-5 py-2 text-sm font-semibold text-bg hover:opacity-90">
            Open My Films
          </a>
          <a href="#add-title" className="inline-flex min-h-10 items-center rounded-full border border-line-strong px-5 py-2 text-sm font-semibold hover:border-accent">
            Submit a new film
          </a>
          <p className="text-xs text-muted">Your film workspace brings preparation, documents, review and delivery together.</p>
        </div>
      </header>

      <nav
        aria-label="Creator workspace navigation"
        className="sticky top-0 z-10 -mx-1 flex gap-1 overflow-x-auto border-y border-line bg-bg/95 px-1 py-2 backdrop-blur"
      >
        {SECTIONS.map(([label, href]) => (
          <a
            key={href}
            href={href}
            className="shrink-0 rounded-full px-3 py-2 text-xs font-medium text-muted transition hover:bg-surface hover:text-fg sm:text-sm"
          >
            {label}
          </a>
        ))}
      </nav>

      <section className="space-y-4" aria-label="Creator overview">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><p className="text-xs font-semibold uppercase tracking-widest text-accent">Your workspace</p><h2 className="font-display text-2xl font-semibold">Your films at a glance</h2></div>
          <span className="text-xs text-muted">Only records authorized for your signed-in account</span>
        </div>
        {titlesQ.isPending ? <p className="text-sm text-muted">Loading your films and next actions…</p> : null}
        {titlesQ.isError ? <div role="alert" className="rounded-xl border border-line bg-surface p-4 text-sm"><p>Your film list could not be loaded. No empty state or zero totals are assumed.</p><button type="button" onClick={() => void titlesQ.refetch()} className="mt-3 font-semibold text-accent underline">Retry</button></div> : null}
        {titlesQ.isSuccess ? <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Metric label="My films" value={titles.length} note="Authorized film records" />
            <Metric label="In progress" value={inProgress.length} note="Preparation, QC or rights review" />
            <Metric label="Licensing ready" value={licensingReady.length} note="Passed Bridge release gates" />
            <Metric label="Live / licensed" value={live.length} note="Buyer or licensed lifecycle" />
          </div>
          <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold">Continue your latest film</h3><p className="text-sm text-muted">Open your most recently updated authorized title.</p></div>{recent[0] ? <Link to="/title/$id" params={{id:recent[0].id}} className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-bg">Continue →</Link> : <a href="#add-title" className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-bg">Add your first film</a>}</div>
            {recent[0] ? <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3"><div><p className="font-medium">{recent[0].name}</p><p className="text-xs text-muted">{recent[0].status.replaceAll("_"," ")} · Updated {formatDate(recent[0].updatedAt)}</p></div><StatusChip status={recent[0].status}/></div> : null}
          </div>
        </> : null}
      </section>
      <section className="grid gap-3 lg:grid-cols-2">
        <InfoPanel eyebrow="Start a submission" title="Add a finished film" description="Create a film record once. Your secure title workspace guides metadata, files, evidence and review." action="Submit a new film" href="#add-title" />
        <InfoPanel eyebrow="Separate creative path" title="Story & Concept" description="Submit a concept separately from a finished-film catalogue record." action="Open Story & Concept" href="#add-title" />
      </section>

      <section id="my-titles" className="scroll-mt-20 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><p className="text-xs font-semibold uppercase tracking-widest text-accent">Your catalogue</p><h2 className="mt-1 font-display text-2xl font-semibold">My Films</h2><p className="mt-1 text-sm text-muted">Only films returned for your authorized Creator account.</p></div>
          <a href="#add-title" className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-bg hover:opacity-90">+ Add a film</a>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5"><TitleList cacheScope={actor.userId} empty="No film records are available for this signed-in account. Do not create a duplicate. Check that you are signed into the Creator or Studio account that owns the existing film, or ask Bridge Admin to verify access." /></div>
      </section>

      <section id="add-title" className="scroll-mt-20 grid gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(300px,0.85fr)]">
        <div className="space-y-3"><p className="text-xs font-semibold uppercase tracking-widest text-accent">Start here</p><h2 className="font-display text-2xl font-semibold">Add New Title</h2><p className="max-w-2xl text-sm leading-relaxed text-muted">Submit a finished film through the existing Bridge form. Submission creates a record; it does not approve QC, ownership, licensing or publication.</p><NewSubmissionPanel /></div>
        <div className="space-y-3 rounded-2xl border border-line bg-surface p-5"><p className="text-xs font-semibold uppercase tracking-widest text-muted">Separate submission path</p><h3 className="font-display text-xl font-semibold">Story & Concept</h3><p className="text-sm leading-relaxed text-muted">Keep story concepts separate from finished-film title records.</p><MyStoryConcepts userId={actor.userId}/></div>
      </section>

      <section id="film-workspace" className="scroll-mt-20 space-y-4">
        <div><p className="text-xs font-semibold uppercase tracking-widest text-accent">One secure workspace per film</p><h2 className="font-display text-2xl font-semibold">Film Workspace</h2><p className="text-sm text-muted">Open a film to manage its metadata, files, production assets and operational workflow. Ownership evidence is grouped in Documents & Ownership.</p></div>
        {titlesQ.isPending ? <p className="text-sm text-muted">Loading film workspaces…</p> : null}
        {titlesQ.isError ? <div role="alert" className="rounded-xl border border-line p-4 text-sm">Film workspaces unavailable. Retry from Home; an error is not an empty catalogue.<button type="button" className="ml-2 font-semibold text-accent underline" onClick={()=>void titlesQ.refetch()}>Retry</button></div> : null}
        {titlesQ.isSuccess ? <div className="rounded-2xl border border-line bg-surface p-4"><TitleList cacheScope={actor.userId} empty="No authorized film workspaces are available for this account."/></div> : null}
        <div className="grid gap-3 md:grid-cols-2">
          <InfoPanel eyebrow="Metadata & credits" title="Film information" description="Open the film to review editable metadata and credits." action="Choose a film" href="#my-titles"/>
          <InfoPanel eyebrow="Secure media" title="Assets & uploads" description="Verified assets and upload history stay inside each film workspace." action="Choose a film" href="#my-titles"/>
          <InfoPanel eyebrow="Review" title="QC & corrections" description="Track reviewer findings and respond to requested corrections. Creator accounts cannot approve QC or Legal decisions." action="Choose a film" href="#my-titles"/>
          <InfoPanel eyebrow="Release" title="Delivery status" description="Delivery appears only after Bridge authorization and required release gates." action="Choose a film" href="#my-titles"/>
        </div>
      </section>

      <section id="my-titles" className="scroll-mt-20 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-accent">Your catalogue</p>
            <h2 className="mt-1 font-display text-2xl font-semibold">My Titles</h2>
            <p className="mt-1 text-sm text-muted">
              Only records returned by the authenticated, server-scoped Creator title query are shown.
            </p>
          </div>
          <a href="#add-title" className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-bg hover:opacity-90">
            + Add a title
          </a>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
          <TitleList cacheScope={actor.userId} empty="No film records are available for this account. Do not create a duplicate. Check that you are signed into the Creator or Studio account that owns the existing film, or ask Bridge Admin to verify access." />
        </div>
      </section>

      <section id="add-title" className="scroll-mt-20 grid gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(300px,0.85fr)]">
        <div className="space-y-3">
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">Start here</p>
          <h2 className="font-display text-2xl font-semibold">Add New Title</h2>
          <p className="max-w-2xl text-sm leading-relaxed text-muted">
            Submit a finished film through the existing Bridge form. Submission creates a record; it does
            not itself approve QC, ownership, licensing or publication.
          </p>
          <NewSubmissionPanel />
        </div>
        <div className="space-y-3 rounded-2xl border border-line bg-surface p-5">
          <p className="text-xs font-semibold uppercase tracking-widest text-muted">Separate submission path</p>
          <h3 className="font-display text-xl font-semibold">Story & Concept</h3>
          <p className="text-sm leading-relaxed text-muted">
            Keep story concepts separate from finished-film title records. A concept submission is not a
            finished film or a license-ready asset.
          </p>
          <MyStoryConcepts userId={actor.userId} />
        </div>
      </section>

      <section id="film-workspace" className="scroll-mt-20 space-y-4">
        <div><p className="text-xs font-semibold uppercase tracking-widest text-accent">One secure workspace per film</p><h2 className="font-display text-2xl font-semibold">Film Workspace</h2><p className="text-sm text-muted">Choose a film below. Its title workspace contains metadata, files, technical preparation and review status. Ownership evidence and legal submission are available in Documents & Ownership above.</p></div>
        {titlesQ.isPending ? <p className="text-sm text-muted">Loading your film workspaces…</p> : null}
        {titlesQ.isError ? <p role="alert" className="rounded-xl border border-line p-4 text-sm text-muted">Film workspaces are unavailable. Retry from Home; no empty catalogue is assumed.</p> : null}
        {titlesQ.isSuccess ? <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5"><TitleList cacheScope={actor.userId} empty="No film workspaces are available for this signed-in account. Verify the account that owns the film before creating a new record." /></div> : null}
        <div className="grid gap-3 md:grid-cols-2">
          <InfoPanel eyebrow="Metadata & credits" title="Film information" description="Open the film to review enabled metadata and credit fields." action="Choose a film" href="#my-titles"/>
          <InfoPanel eyebrow="Secure files" title="Assets & uploads" description="Upload and review verified assets within the selected film's secure workspace." action="Choose a film" href="#my-titles"/>
          <InfoPanel eyebrow="Review" title="QC & corrections" description="Track reviewer feedback and respond to correction requests. Creators cannot approve QC or Legal decisions." action="Choose a film" href="#my-titles"/>
          <InfoPanel eyebrow="Release" title="Delivery status" description="Delivery becomes available only after Bridge authorization and the required release gates." action="Choose a film" href="#my-titles"/>
        </div>
      </section>

      <section id="ownership-legal-submission" className="scroll-mt-20 space-y-3">
        <div><p className="text-xs font-semibold uppercase tracking-widest text-accent">Rights and evidence</p><h2 className="font-display text-2xl font-semibold">Documents & Ownership</h2><p className="text-sm text-muted">Your private document vault and ownership declaration remain separate from any approval decision.</p></div>
        <CreatorDocumentVault userId={actor.userId}/>
        <CreatorOwnershipLegalSubmission/>
      </section>

      <section id="creator-services" className="scroll-mt-20 space-y-3">
        <div><p className="text-xs font-semibold uppercase tracking-widest text-accent">Support</p><h2 className="font-display text-2xl font-semibold">Services</h2></div>
        <ProductsServicesCatalogue audience="Creator"/>
        <ServiceCentre audience="Creator" userId={actor.userId}/>
      </section>

      <section id="updates" className="scroll-mt-20 rounded-2xl border border-line bg-surface p-5 sm:p-6">
        <p className="text-xs font-semibold uppercase tracking-widest text-accent">Stay informed</p>
        <h2 className="mt-1 font-display text-2xl font-semibold">Film Updates</h2>
        <p className="mt-2 text-sm text-muted">Recent film status changes appear in the title list and workspace timeline. Service notifications are available in Services.</p>
        <a href="#my-titles" className="mt-3 inline-flex text-sm font-semibold text-accent hover:underline">Review my films →</a>
      </section>

      <section id="statements" className="scroll-mt-20 rounded-2xl border border-line bg-surface p-5 sm:p-6">
        <p className="text-xs font-semibold uppercase tracking-widest text-muted">Creator finance</p>
        <h2 className="mt-1 font-display text-2xl font-semibold">Statements</h2>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted">
          Creator earnings, commissions, adjustments and downloadable statements are shown only when
          verified creator-payable ledger and reconciliation data are available. Title licensing values
          are not treated as creator earnings.
        </p>
        <p className="mt-4 inline-flex rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">
          NOT VERIFIED · No statement feed connected
        </p>
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5 text-xs text-muted">
        <p>Creator access is limited to your own authorized records. QC, Legal and publishing approvals remain separate.</p>
        <Link to="/account" className="font-semibold hover:text-fg">Manage account →</Link>
      </footer>
    </div>
  );
}

function Metric({ label, value, note }: { label: string; value: number; note: string }) {
  return (
    <article className="rounded-xl border border-line bg-surface p-4">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className="mt-2 font-display text-2xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-muted">{note}</p>
    </article>
  );
}

function InfoPanel({
  id,
  eyebrow,
  title,
  description,
  action,
  href,
}: {
  id?: string;
  eyebrow: string;
  title: string;
  description: string;
  action: string;
  href: string;
}) {
  return (
    <article id={id} className="scroll-mt-20 rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <p className="text-xs font-semibold uppercase tracking-widest text-accent">{eyebrow}</p>
      <h2 className="mt-2 font-display text-xl font-semibold">{title}</h2>
      <p className="mt-2 text-sm leading-relaxed text-muted">{description}</p>
      <a href={href} className="mt-4 inline-flex text-sm font-semibold text-accent hover:underline">
        {action} →
      </a>
    </article>
  );
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "date unavailable"
    : date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}
