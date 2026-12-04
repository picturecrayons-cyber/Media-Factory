import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { StatusChip } from "@/components/bridge/status-rail";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { NewSubmissionPanel } from "@/components/bridge/new-submission-panel";
import { ProductsServicesCatalogue } from "@/components/bridge/products-services-catalogue";
import { ServiceCentre } from "@/components/bridge/service-centre";
import { listTitles } from "@/lib/bridge/titles";
import { OwnerDistributionInterestDesk } from "@/components/bridge/distribution-interest-desk";
import { TitleFinanceWorkspace } from "@/components/bridge/title-finance-workspace";
import { CreatorDocumentVault } from "@/components/bridge/creator-document-vault";

export const Route = createFileRoute("/creator")({ component: Creator });

const LIVE = new Set(["LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"]);
const IN_PROGRESS = new Set(["UPLOADING", "PREPARING", "QC_REVIEW", "RIGHTS_REVIEW"]);

const SECTIONS = [
  ["Home", "#home"],
  ["My Films", "#my-films"],
  ["Documents", "#documents"],
  ["Add Film", "#add-film"],
  ["Distribution", "#distribution-interest"],
  ["Services", "#services"],
  ["Finance", "#finance"],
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

function CreatorDashboard({ actor }: { actor: { userId: string; organizationId?: string | null; accountType: string; internalRole: string | null } }) {
  const titlesQ = useQuery({
    queryKey: ["bridge-titles", actor.userId],
    queryFn: () => listTitles(),
    retry: 1,
  });
  const titles = titlesQ.data?.titles ?? [];
  const inProgress = titles.filter((title) => IN_PROGRESS.has(title.status)).length;
  const live = titles.filter((title) => LIVE.has(title.status)).length;
  const latest = [...titles].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-1 pb-12">
      <header id="home" className="rounded-2xl border border-line bg-surface p-5 sm:p-7">
        <p className="text-xs font-semibold uppercase tracking-widest text-accent">Crayons Bridge · Creator Desk</p>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-3xl font-semibold tracking-tight">Your films, in one place.</h1>
            <p className="mt-2 max-w-2xl text-sm text-muted">Add a film, upload its files and follow review updates. Bridge manages the workflow.</p>
          </div>
          <a href="#add-film" className="inline-flex min-h-10 items-center rounded-full bg-accent px-5 py-2 text-sm font-semibold text-bg">+ Add a film</a>
        </div>
      </header>

      <nav aria-label="Creator workspace navigation" className="sticky top-0 z-10 -mx-1 flex gap-1 overflow-x-auto border-y border-line bg-bg/95 px-1 py-2 backdrop-blur">
        {SECTIONS.map(([label, href]) => (
          <a key={href} href={href} className="shrink-0 rounded-full px-3 py-2 text-sm font-medium text-muted hover:bg-surface hover:text-fg">{label}</a>
        ))}
      </nav>

      <section aria-label="Your films" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-xl font-semibold">Your films</h2>
          <span className="text-xs text-muted">Only films your account can access</span>
        </div>
        {titlesQ.isPending ? <p className="text-sm text-muted">Loading your films…</p> : null}
        {titlesQ.isError ? (
          <div role="alert" className="rounded-xl border border-line bg-surface p-4 text-sm">
            <p>We could not load your films. Your records have not been changed.</p>
            <button type="button" onClick={() => void titlesQ.refetch()} className="mt-2 font-semibold text-accent underline">Try again</button>
          </div>
        ) : null}
        {titlesQ.isSuccess ? (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <Metric label="My films" value={titles.length} />
              <Metric label="In progress" value={inProgress} />
              <Metric label="Live / licensed" value={live} />
            </div>
            {latest ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4">
                <div className="min-w-0">
                  <p className="text-xs text-muted">Continue where you left off</p>
                  <p className="mt-1 truncate font-semibold">{latest.name}</p>
                  <div className="mt-1"><StatusChip status={latest.status} /></div>
                </div>
                <Link to="/title/$id" params={{ id: latest.id }} className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-bg">Open film →</Link>
              </div>
            ) : (
              <p className="rounded-xl border border-dashed border-line p-4 text-sm text-muted">No films are linked to this account yet. If you already submitted a film, ask Bridge support to check account access before creating it again.</p>
            )}
          </>
        ) : null}
      </section>

      <section id="my-films" className="scroll-mt-20 space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><h2 className="font-display text-xl font-semibold">My Films</h2><p className="text-sm text-muted">Open a film to edit details, upload files or submit legal documents.</p></div>
          <a href="#add-film" className="text-sm font-semibold text-accent hover:underline">+ Add a film</a>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <TitleList cacheScope={actor.userId} empty="No films found for this account. If a film already exists, contact Bridge support before creating another record." />
        </div>
      </section>

      <section id="add-film" className="scroll-mt-20 space-y-3">
        <div><h2 className="font-display text-xl font-semibold">Add a film or story</h2><p className="text-sm text-muted">Start with only the basic details. You can add the rest inside the film workspace.</p></div>
        <NewSubmissionPanel />
        <details className="rounded-xl border border-line bg-surface p-4">
          <summary className="cursor-pointer font-semibold">My story / concept submissions</summary>
          <div className="mt-3"><MyStoryConcepts userId={actor.userId} /></div>
        </details>
      </section>

      <section id="documents" className="scroll-mt-20 space-y-3">
        <div><h2 className="font-display text-xl font-semibold">Document Vault</h2><p className="text-sm text-muted">Upload private PDFs, verify them and attach evidence to films you are authorized to manage.</p></div>
        <CreatorDocumentVault userId={actor.userId} />
      </section>

      <section id="distribution-interest" className="scroll-mt-20"><OwnerDistributionInterestDesk userId={actor.userId} /></section>

      <section id="services" className="scroll-mt-20 space-y-4">
        <div><h2 className="font-display text-xl font-semibold">Services</h2><p className="text-sm text-muted">Request help with production, editing, QC, legal documents or distribution.</p></div>
        <ProductsServicesCatalogue audience="Creator" />
        <ServiceCentre audience="Creator" userId={actor.userId} />
      </section>

      <section id="finance" className="scroll-mt-20"><TitleFinanceWorkspace actor={actor} /></section>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-xs text-muted">
        <p>Your film, ownership, QC and publishing approvals remain protected by separate review steps.</p>
        <Link to="/account" className="font-semibold hover:text-fg">Account settings →</Link>
      </footer>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return <article className="rounded-xl border border-line bg-surface p-4"><p className="text-xs text-muted">{label}</p><p className="mt-1 font-display text-2xl font-semibold tabular-nums">{value}</p></article>;
}
