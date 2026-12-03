import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueries } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { WorkspaceNavigation } from "@/components/bridge/workspace-navigation";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { listCreatorOwnedTitles } from "@/lib/bridge/titles";
import { listCreatorOwnedAssets } from "@/lib/bridge/creator-workspace";
import { getTitleRevenue } from "@/lib/bridge/workflow";
import type { BridgeTitle } from "@/lib/bridge/types";

export const Route = createFileRoute("/creator/$section")({ component: CreatorSectionRoute });

const TITLE_SECTIONS = new Set([
  "my-titles", "metadata-credits", "rights-ownership", "my-assets",
  "review-corrections", "delivery-status", "statements",
]);

const PAGE_COPY: Record<string, { title: string; description: string }> = {
  "my-titles": { title: "My Titles", description: "Finished-film records owned by your authenticated Creator account." },
  "add-title": { title: "Add New Title", description: "Finished-film intake and Story / Concept curation are separate submission paths." },
  "story-concept": { title: "Story & Concept", description: "Your concept submissions remain separate from finished-film title records." },
  "metadata-credits": { title: "Metadata & Credits", description: "Review the descriptive metadata and credits recorded for each of your titles." },
  "rights-ownership": { title: "Rights & Ownership", description: "Track the title-level rights workflow without exposing internal legal evidence or reviewer notes." },
  "my-assets": { title: "My Assets", description: "Check whether title artwork and master-file references have been recorded. Secure object paths are never shown." },
  "review-corrections": { title: "Review & Corrections", description: "See creator-visible lifecycle status. Internal QC notes, legal findings and approval controls remain restricted." },
  "delivery-status": { title: "Delivery Status", description: "Follow authorized delivery milestones. Submission or upload alone never authorizes publication to Crayons Loop." },
  "statements": { title: "Statements", description: "Review captured Loop rental receipts and verified settlement evidence for your own titles. Unreconciled amounts are never shown as payable earnings." },
  "account-access": { title: "Account & Access", description: "Manage your profile, login and account security." },
};

function CreatorSectionRoute() {
  const { section } = Route.useParams();
  return <RequireBridge allow="creator">{(actor) => (
    <BridgeShell actor={actor} title="Creator Workspace" workspace="creator">
      <CreatorSection section={section} actor={actor} />
    </BridgeShell>
  )}</RequireBridge>;
}

function CreatorSection({ section, actor }: {
  section: string;
  actor: { userId: string; organizationId?: string | null };
}) {
  const page = PAGE_COPY[section];
  const titlesQ = useQuery({
    queryKey: ["bridge-creator-owned-titles", actor.userId],
    queryFn: () => listCreatorOwnedTitles(),
    enabled: TITLE_SECTIONS.has(section),
    retry: 1,
  });
  const titles = titlesQ.data?.titles ?? [];

  if (!page) return <p role="alert">Creator page not found.</p>;

  return <div className="mx-auto grid max-w-7xl gap-5 pb-12 lg:grid-cols-[230px_minmax(0,1fr)]">
    <WorkspaceNavigation mode="creator" active={section} />
    <main className="min-w-0 space-y-5">
      <header className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Crayons Bridge · Creator Desk</p>
        <h1 className="font-display text-3xl font-semibold">{page.title}</h1>
        <p className="text-sm text-muted">{page.description}</p>
      </header>

      {section === "add-title" ? <div className="grid gap-3 sm:grid-cols-2">
        <ActionLink href="/submit-film" title="Submit a finished film" detail="Create a film record and provide its metadata and assets for Bridge review." />
        <ActionLink href="/submit-concept" title="Submit a Story or Concept" detail="Separate curation intake · ₹1,499 plus applicable GST." />
      </div> : null}

      {section === "story-concept" ? <MyStoryConcepts /> : null}
      {section === "account-access" ? <ActionLink href="/account" title="Open Account & Access" detail="Profile, organization and account security settings." /> : null}

      {TITLE_SECTIONS.has(section) ? (
        titlesQ.isPending ? <p role="status" className="rounded-xl border border-line p-4 text-sm text-muted">Loading your authorized title records…</p> :
        titlesQ.isError ? <div role="alert" className="rounded-xl border border-line p-4 text-sm"><p>Your title records could not be loaded. No records are assumed.</p><button className="mt-2 font-semibold text-accent underline" onClick={() => void titlesQ.refetch()}>Retry</button></div> :
        <CreatorWorkflow section={section} titles={titles} />
      ) : null}
    </main>
  </div>;
}

function CreatorWorkflow({ section, titles }: { section: string; titles: BridgeTitle[] }) {
  if (!titles.length) return <div className="rounded-xl border border-line bg-surface p-5"><p className="font-semibold">No title records available</p><p className="mt-1 text-sm text-muted">Only records authorized for this Creator account can appear here.</p></div>;

  if (section === "metadata-credits") return <div className="space-y-3">
    {titles.map((title) => <article key={title.id} className="rounded-xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-semibold">{title.name}</h2><p className="mt-1 text-xs text-muted">{title.language} · {title.year ?? "Year not supplied"} · {title.runtimeMinutes ? `${title.runtimeMinutes} min` : "Runtime not supplied"}</p></div><a className="text-sm font-semibold text-accent" href={`/title/${title.id}`}>Edit in title workspace →</a></div>
      <p className="mt-3 text-sm text-muted">{title.synopsis || "Synopsis not supplied."}</p>
      <div className="mt-3 border-t border-line pt-3"><p className="text-xs font-semibold uppercase tracking-wide text-muted">Credits</p>{title.credits.length ? <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">{title.credits.map((credit, index) => <li key={`${credit.role}-${credit.name}-${index}`}>{credit.role}: {credit.name}</li>)}</ul> : <p className="mt-1 text-sm text-muted">No credits recorded yet.</p>}</div>
    </article>)}
  </div>;

  if (section === "rights-ownership") return <div className="space-y-3">
    {titles.map((title) => <article key={title.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-5">
      <div><h2 className="font-semibold">{title.name}</h2><p className="mt-1 text-xs text-muted">Current title lifecycle: {title.status.replaceAll("_", " ")}</p><p className="mt-2 max-w-2xl text-sm text-muted">Submit or update owner-facing information in the title workspace. Internal agreements, legal evidence, reviewer findings and approval controls are not available in this Creator view.</p></div>
      <a className="text-sm font-semibold text-accent" href={`/title/${title.id}`}>Open rights workspace →</a>
    </article>)}
  </div>;

  if (section === "my-assets") return <div className="space-y-3">
    {titles.map((title) => <CreatorAssetCard key={title.id} title={title} />)}
  </div>;

  if (section === "review-corrections") return <div className="space-y-3">
    {titles.map((title) => <article key={title.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-5">
      <div><h2 className="font-semibold">{title.name}</h2><p className="mt-1 text-sm text-muted">Creator-visible status: {title.status.replaceAll("_", " ")}</p><p className="mt-1 text-xs text-muted">Internal QC notes, legal findings and approval controls are restricted to authorized reviewers.</p></div>
      <a className="text-sm font-semibold text-accent" href={`/title/${title.id}`}>View available feedback →</a>
    </article>)}
  </div>;

  if (section === "delivery-status") return <div className="space-y-3">
    <div className="rounded-xl border border-line bg-surface p-5"><h2 className="font-semibold">Authorized deliveries</h2><p className="mt-1 text-sm text-muted">Delivery records are available only when Bridge has authorized the relevant handover. This title summary does not infer delivery completion from upload or review status.</p><a className="mt-3 inline-block text-sm font-semibold text-accent" href="/deliveries">Open delivery records →</a></div>
    {titles.map((title) => <article key={title.id} className="flex items-center justify-between gap-3 rounded-xl border border-line p-4"><div><h3 className="font-semibold">{title.name}</h3><p className="mt-1 text-xs text-muted">Title status: {title.status.replaceAll("_", " ")}</p></div><a className="text-sm font-semibold text-accent" href={`/title/${title.id}`}>Open title →</a></article>)}
  </div>;

  if (section === "statements") return <CreatorStatements titles={titles} />;

  return <div className="divide-y divide-line rounded-xl border border-line bg-surface">
    {titles.map((title) => <a key={title.id} href={`/title/${title.id}`} className="flex flex-wrap items-center justify-between gap-3 p-4 hover:bg-elevated">
      <span><span className="block font-semibold">{title.name}</span><span className="mt-1 block text-xs text-muted">{title.language} · {title.year ?? "Year not supplied"}</span></span>
      <span className="text-right text-xs font-semibold text-muted">{title.status.replaceAll("_", " ")}<span className="mt-1 block text-accent">Open title workspace →</span></span>
    </a>)}
  </div>;
}

function formatInrPaise(value: number): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(value / 100);
}

function CreatorStatements({ titles }: { titles: BridgeTitle[] }) {
  const results = useQueries({
    queries: titles.map((title) => ({
      queryKey: ["bridge-creator-title-revenue", title.id],
      queryFn: () => getTitleRevenue({ data: { titleId: title.id } }),
      retry: 1,
    })),
  });

  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-line bg-surface p-5">
        <h2 className="font-semibold">Settlement status</h2>
        <p className="mt-1 text-sm text-muted">Statements remain in reconciliation until captured payments, approved rights terms and external settlement evidence are matched. A title licensing fee is not treated as Creator earnings.</p>
        <p className="mt-3 inline-flex rounded-full border border-line px-3 py-1 text-xs font-semibold">RECONCILIATION REQUIRED</p>
      </div>
      {titles.map((title, index) => {
        const query = results[index];
        const data = query?.data;
        return (
          <article key={title.id} className="space-y-3 rounded-xl border border-line bg-surface p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><h3 className="font-semibold">{title.name}</h3><p className="mt-1 text-xs text-muted">Title-scoped Loop rental receipts</p></div>
              <a className="text-sm font-semibold text-accent" href={`/title/${title.id}`}>Open title →</a>
            </div>
            {query?.isPending ? <p role="status" className="text-sm text-muted">Loading verified payment records…</p> :
              query?.isError ? <p role="alert" className="text-sm text-muted">Payment records could not be verified. No earnings or payout amount is assumed.</p> :
              <>
                {data?.receipts.length ? (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[560px] text-left text-sm">
                      <thead><tr className="border-b border-line text-xs text-muted"><th className="py-2 pr-4">Purchase date</th><th className="py-2 pr-4">Captured rental</th><th className="py-2">Producer share</th></tr></thead>
                      <tbody>{data.receipts.map((receipt) => (
                        <tr key={receipt.paymentId} className="border-b border-line/70">
                          <td className="py-3 pr-4">{new Date(receipt.purchasedAt).toLocaleDateString("en-IN")}</td>
                          <td className="py-3 pr-4">{receipt.amountPaise !== null && receipt.currency === "INR" ? formatInrPaise(receipt.amountPaise) : "Amount awaiting provider verification"}</td>
                          <td className="py-3">{receipt.grossProducerSharePaise !== null ? formatInrPaise(receipt.grossProducerSharePaise) + " · estimated" : "Awaiting one approved rights share for purchase date"}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                ) : <p className="rounded-lg border border-dashed border-line p-4 text-sm text-muted">No captured Loop rental receipts are recorded for this title.</p>}
                {data?.settlementEvidence.length ? <div className="border-t border-line pt-3"><p className="text-xs font-semibold uppercase tracking-wide text-muted">External settlement evidence</p><p className="mt-1 text-sm text-muted">{data.settlementEvidence.length} evidence record(s) awaiting independent reconciliation. These are not marked as paid or settled.</p></div> : null}
                <p className="text-xs text-muted">Status: {data?.statementStatus ?? "RECONCILIATION_REQUIRED"}. No payout request or transfer is initiated from this page.</p>
              </>
            }
          </article>
        );
      })}
    </section>
  );
}

function ActionLink({ href, title, detail }: { href: string; title: string; detail: string }) {
  return <a href={href} className="rounded-xl border border-line bg-surface p-5 transition hover:border-accent">
    <h2 className="font-semibold">{title}</h2><p className="mt-1 text-sm text-muted">{detail}</p><span className="mt-3 inline-block text-sm font-semibold text-accent">Open →</span>
  </a>;
}

function CreatorAssetCard({ title }: { title: BridgeTitle }) {
  const assetsQ = useQuery({
    queryKey: ["bridge-creator-assets", title.id],
    queryFn: () => listCreatorOwnedAssets({ data: { titleId: title.id } }),
    retry: 1,
  });
  return (
    <article className="rounded-xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="font-semibold">{title.name}</h2><p className="mt-1 text-xs text-muted">Verified asset inventory · object paths are private</p></div>
        <a className="text-sm font-semibold text-accent" href={`/title/${title.id}`}>Open secure file workspace →</a>
      </div>
      {assetsQ.isPending ? <p className="mt-4 text-sm text-muted">Loading verified assets…</p> :
        assetsQ.isError ? <div role="alert" className="mt-4 text-sm text-muted"><p>Asset inventory could not be loaded. No file status is assumed.</p><button className="mt-2 font-semibold text-accent underline" onClick={() => void assetsQ.refetch()}>Retry</button></div> :
        assetsQ.data.assets.length ? <ul className="mt-4 grid gap-2 sm:grid-cols-2">
          {assetsQ.data.assets.map((asset) => <li key={asset.id} className="flex items-center justify-between gap-3 rounded-lg border border-line p-3 text-sm">
            <span><span className="block font-medium">{asset.kind.replaceAll("_", " ")}</span><span className="text-xs text-muted">{asset.contentType || "File type not supplied"} · {asset.byteSize ? `${(asset.byteSize / (1024 * 1024)).toFixed(1)} MB` : "Size unavailable"}</span></span>
            <span className="shrink-0 text-xs font-semibold text-accent">{asset.verified ? "VERIFIED" : "NOT VERIFIED"}</span>
          </li>)}
        </ul> : <p className="mt-4 rounded-lg border border-dashed border-line p-4 text-sm text-muted">No verified assets are recorded for this title yet.</p>}
    </article>
  );
}
