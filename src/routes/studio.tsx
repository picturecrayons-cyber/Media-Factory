import { createFileRoute, Link } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { StudioMemberDesk } from "@/components/bridge/studio-member-desk";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";

export const Route = createFileRoute("/studio")({ component: Studio });

const products = [
  { title: "Studio Library", description: "Finished films, concepts, masters and artwork.", href: "#titles", tag: "Titles" },
  { title: "Production OS", description: "Projects, milestones, schedules, call sheets and crew.", href: "/studio/production", tag: "Production" },
  { title: "DIT & Camera-to-Cloud", description: "Camera-card manifests, checksum evidence and dual-vault verification.", href: "#dit", tag: "Media operations" },
  { title: "Distribution & Delivery", description: "Track authorised deliveries and handovers.", href: "/deliveries", tag: "Distribution" },
];

const services = [
  { title: "Studio account", description: "Organisation profile and verified members.", href: "/account", tag: "Account" },
  { title: "New finished film", description: "Submit a completed film for Bridge review.", href: "/submit-film", tag: "Submission" },
  { title: "Story / concept", description: "Submit a project for separate curation.", href: "/submit-concept", tag: "Development" },
];

function Tile({ item }: { item: { title: string; description: string; href: string; tag: string } }) {
  const content = <><span className="text-[10px] font-semibold uppercase tracking-[0.15em] text-accent">{item.tag}</span><h3 className="mt-3 text-lg font-semibold">{item.title}</h3><p className="mt-2 text-sm leading-6 text-muted">{item.description}</p><span className="mt-5 inline-flex text-sm font-semibold text-accent">Open workspace →</span></>;
  return item.href.startsWith("/") ? <Link to={item.href} className="group rounded-xl border border-line bg-surface p-5 transition hover:-translate-y-0.5 hover:border-accent">{content}</Link> : <a href={item.href} className="group rounded-xl border border-line bg-surface p-5 transition hover:-translate-y-0.5 hover:border-accent">{content}</a>;
}

function Studio() {
  return <RequireBridge allow="studio">{(actor) => (
    <BridgeShell actor={actor} title="Studio OS">
      <div className="mx-auto max-w-6xl space-y-10 pb-16">
        <section className="rounded-2xl border border-line bg-surface p-6 sm:p-8">
          <div className="flex flex-wrap items-end justify-between gap-5">
            <div><p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Studio command home</p><h2 className="mt-2 font-display text-3xl font-semibold sm:text-4xl">{actor.organizationName || actor.displayName}</h2><p className="mt-3 max-w-2xl text-sm leading-6 text-muted">One workspace for your studio's titles, production operations, media handover and distribution. Access to records and actions remains controlled by server-side membership permissions.</p></div>
            <Link to="/deliveries" className="rounded-lg border border-line px-4 py-2.5 text-sm font-semibold hover:border-accent">View deliveries ↗</Link>
          </div>
        </section>
        <section aria-labelledby="studio-products">
          <div className="mb-4"><p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">Studio platform</p><h2 id="studio-products" className="mt-1 text-2xl font-semibold">Main products</h2><p className="mt-1 text-sm text-muted">Core operating systems for your studio.</p></div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{products.map((item) => <Tile key={item.title} item={item} />)}</div>
        </section>
        <section aria-labelledby="studio-services">
          <div className="mb-4"><p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">Studio support</p><h2 id="studio-services" className="mt-1 text-2xl font-semibold">Services</h2><p className="mt-1 text-sm text-muted">Account, onboarding and submission workflows.</p></div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{services.map((item) => <Tile key={item.title} item={item} />)}</div>
        </section>
        <section id="titles" className="scroll-mt-28 space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">Studio Library</p><h2 className="mt-1 text-2xl font-semibold">Titles & concepts</h2><p className="mt-1 text-sm text-muted">Only titles authorised for this studio account are displayed. QC, Legal and Rights outcomes are separate review gates.</p></div><Link to="/submit-film" className="rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-white">+ New finished film</Link></div>
          <TitleList empty="No finished films are currently returned for this studio account." />
          <MyStoryConcepts />
        </section>
        <section id="production" className="scroll-mt-28 space-y-4">
          <div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">Production OS</p><h2 className="mt-1 text-2xl font-semibold">Productions & planning</h2><p className="mt-1 text-sm text-muted">A dedicated home for project tracking, schedules, call sheets, crew and milestones.</p></div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[["Projects","Project records and title links"],["Milestones","Production progress and due dates"],["Schedule & Call Sheets","Shoot days, locations and call times"],["Crew & Resources","Crew assignments and production resources"]].map(([title, description]) => <article key={title} className="rounded-xl border border-line bg-surface p-4"><h3 className="font-semibold">{title}</h3><p className="mt-2 text-sm text-muted">{description}</p><span className="mt-4 inline-flex rounded-full border border-line px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted">Module integration pending</span></article>)}</div>
        </section>
        <section id="dit" className="scroll-mt-28 space-y-4">
          <div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">Media operations</p><h2 className="mt-1 text-2xl font-semibold">DIT & Camera-to-Cloud</h2><p className="mt-1 max-w-3xl text-sm leading-6 text-muted">Register source-card manifests and verify the Primary and Recovery copies independently. DIT sign-off is available only after server-side verification succeeds.</p></div>
          <DitAgentDesk actor={actor} />
        </section>
        <section id="members" className="scroll-mt-28 space-y-4">
          <div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">Organisation</p><h2 className="mt-1 text-2xl font-semibold">Members & roles</h2><p className="mt-1 text-sm text-muted">Verified organisation roster. Role changes and invitations remain unavailable until the permission-management workflow is enabled.</p></div>
          <StudioMemberDesk />
        </section>
        <section className="rounded-xl border border-line bg-surface p-5">
          <h2 className="text-lg font-semibold">Payments & statements</h2>
          <p className="mt-1 text-sm text-muted">Production service payments will be attached to approved quotes and orders. Razorpay checkout, captured-payment verification, refunds and settlement reporting must be verified in Test Mode before live collection is enabled.</p>
          <div className="mt-4 flex flex-wrap gap-2"><span className="rounded-full border border-line px-3 py-1.5 text-xs text-muted">Razorpay integration · Test verification required</span><span className="rounded-full border border-line px-3 py-1.5 text-xs text-muted">No live payments enabled</span></div>
        </section>
      </div>
    </BridgeShell>
  )}</RequireBridge>;
}
