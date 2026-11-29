import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleGallery } from "@/components/bridge/title-gallery";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { listTitles } from "@/lib/bridge/titles";

export const Route = createFileRoute("/creator")({ component: Creator });

function Creator() {
  return <RequireBridge allow="creator">{(actor) => <BridgeShell actor={actor} title="Creator Home"><CreatorHome actor={actor} /></BridgeShell>}</RequireBridge>;
}

function CreatorHome({ actor }: { actor: { userId: string; displayName?: string } }) {
  const titlesQ = useQuery({ queryKey: ["bridge-titles", actor.userId], queryFn: () => listTitles(), staleTime: 30_000, retry: 1 });
  const titles = (titlesQ.data?.titles ?? []).filter((title) => !title.archivedAt);
  const inProgress = titles.filter((title) => ["DRAFT","UPLOADING","PREPARING","QC_REVIEW","RIGHTS_REVIEW"].includes(title.status)).length;
  const ready = titles.filter((title) => ["LICENSING_READY","LIVE_FOR_BUYERS","IN_NEGOTIATION","LICENSED","DELIVERED"].includes(title.status)).length;
  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-12">
      <section className="rounded-3xl border border-line bg-surface p-5 sm:p-7">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Creator workspace</p>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
          <div><h2 className="font-display text-3xl font-semibold">Your films. Your rights. Your Bridge.</h2><p className="mt-2 max-w-2xl text-sm text-muted">Submit once, open your workspace immediately, and follow secure verification, review and authorized delivery from one place.</p></div>
          <Link to="/deliveries" className="rounded-full border border-line px-4 py-2 text-sm font-semibold">Updates & Deliveries</Link>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl bg-elevated p-4"><p className="text-xs text-muted">My titles</p><p className="mt-1 text-2xl font-semibold">{titlesQ.isPending || titlesQ.isError ? "—" : titles.length}</p></div>
          <div className="rounded-2xl bg-elevated p-4"><p className="text-xs text-muted">In progress</p><p className="mt-1 text-2xl font-semibold">{titlesQ.isPending || titlesQ.isError ? "—" : inProgress}</p></div>
          <div className="rounded-2xl bg-elevated p-4"><p className="text-xs text-muted">Licensing / live stages</p><p className="mt-1 text-2xl font-semibold">{titlesQ.isPending || titlesQ.isError ? "—" : ready}</p></div>
        </div>
        <div className="mt-5 flex flex-wrap gap-3"><Link to="/submit-film" className="rounded-full bg-fg px-5 py-3 text-sm font-semibold text-bg">+ Submit Finished Film</Link><Link to="/workspace" className="rounded-full border border-line px-5 py-3 text-sm font-semibold">My Title Gallery</Link></div>
      </section>
      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3"><div><h3 className="font-display text-xl font-semibold">My Films</h3><p className="mt-1 text-sm text-muted">Your workspace opens immediately after submission. Super Admin review happens separately.</p></div><Link to="/workspace" className="text-sm font-semibold text-accent hover:underline">View all →</Link></div>
        {titlesQ.isPending ? <p className="py-5 text-sm text-muted">Loading your titles…</p> : titlesQ.isError ? <p role="alert" className="rounded-xl border border-line p-4 text-sm">Your title gallery is unavailable. <button type="button" className="font-semibold text-accent underline" onClick={()=>void titlesQ.refetch()}>Retry</button></p> : <TitleGallery titles={titles} empty="Your first submitted film will appear here." />}
      </section>
      <section className="grid gap-4 lg:grid-cols-2">
        <article className="rounded-2xl border border-line bg-surface p-5"><p className="text-xs font-semibold uppercase tracking-widest text-accent">Bridge workflow</p><h3 className="mt-1 font-display text-xl font-semibold">Secure, clear and trackable</h3><ul className="mt-3 space-y-2 text-sm text-muted"><li>• Secure file storage and verification</li><li>• QC, Rights and Legal review status</li><li>• Controlled buyer access and delivery</li><li>• Title activity and audit history</li></ul></article>
        <article className="rounded-2xl border border-line bg-surface p-5"><p className="text-xs font-semibold uppercase tracking-widest text-accent">Optional professional support</p><h3 className="mt-1 font-display text-xl font-semibold">Need help preparing your film?</h3><p className="mt-2 text-sm text-muted">Artwork, subtitles, post-production, rights documentation and distribution support can be recommended based on the title package. Requests remain optional and separate from all approval decisions.</p><p className="mt-3 text-xs text-muted">Service enquiry and quotation activation requires verified service availability and approved pricing. No unconfigured service or price is displayed as purchasable.</p></article>
      </section>
      <section className="rounded-2xl border border-line bg-surface p-5"><details><summary className="cursor-pointer text-sm font-semibold">My Story / Concept submissions</summary><div className="mt-3"><MyStoryConcepts actor={actor} /></div></details></section>
    </div>
  );
}
