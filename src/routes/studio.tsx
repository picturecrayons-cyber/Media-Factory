import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { StudioMemberDesk } from "@/components/bridge/studio-member-desk";
import { DitAgentDesk } from "@/components/bridge/dit-agent-desk";

export const Route = createFileRoute("/studio")({ component: Studio });

const comingSoonModules = [
  ["Productions", "Project-level production tracking and milestones.", "01"],
  ["Schedule", "Shared production and delivery calendar.", "02"],
  ["Statements", "Licensing statements and settlement reporting.", "03"],
  ["Insights", "Verified portfolio and performance analytics.", "04"],
] as const;

const workspaceLinks = [
  { href: "#studio-titles", number: "01", title: "Titles", description: "Finished films and story concepts", detail: "Manage your catalogue" },
  { href: "#studio-dit", number: "02", title: "Production & DIT", description: "Camera-card ingest and media handover", detail: "Open ingest desk" },
  { href: "#studio-members", number: "03", title: "Members", description: "Manage verified studio membership and access", detail: "Manage team access" },
] as const;

function Studio() {
  const [titleSearch, setTitleSearch] = useState("");

  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio Home">
          <div className="mx-auto max-w-6xl space-y-8 pb-16">
            <section className="relative overflow-hidden rounded-2xl border border-[#cde8f3] bg-gradient-to-br from-[#f0fbff] via-white to-[#e9f7fc] p-5 sm:p-8 lg:p-9">
              <div aria-hidden="true" className="pointer-events-none absolute -right-12 -top-20 h-64 w-64 rounded-full border-[36px] border-[#d9f1f9]/70" />
              <div aria-hidden="true" className="pointer-events-none absolute -bottom-24 right-28 h-52 w-52 rounded-full bg-[#e0f4fa]/70 blur-2xl" />
              <div className="relative grid gap-6 lg:grid-cols-[1fr_auto] lg:items-end">
                <div className="max-w-2xl">
                  <p className="text-xs font-bold uppercase tracking-[0.18em] text-accent">Studio workspace</p>
                  <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight text-[#142c3a] sm:text-4xl">
                    {actor.organizationName || actor.displayName}
                  </h2>
                  <p className="mt-3 max-w-xl text-sm leading-6 text-[#536b78] sm:text-base">
                    Your production workspace for studio-owned titles, media delivery and team coordination.
                  </p>
                  <p className="mt-4 inline-flex items-center gap-2 rounded-full border border-[#c8e5ef] bg-white/80 px-3 py-1.5 text-xs font-medium text-[#416273]">
                    <span className="h-2 w-2 rounded-full bg-[#26956b]" />
                    Studio workspace access is active
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link to="/submit-film" className="inline-flex min-h-11 items-center justify-center rounded-lg bg-[#007291] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#005f78]">
                    Submit finished film <span aria-hidden="true" className="ml-2">↗</span>
                  </Link>
                  <Link to="/deliveries" className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[#c7dfe9] bg-white px-5 py-2.5 text-sm font-semibold text-[#24495a] transition hover:border-accent">
                    View deliveries
                  </Link>
                </div>
              </div>
            </section>

            <section aria-label="Studio workspace shortcuts" className="grid gap-3 md:grid-cols-3">
              {workspaceLinks.map((item) => (
                <a key={item.href} href={item.href} className="group rounded-xl border border-line bg-surface p-4 transition duration-150 hover:-translate-y-0.5 hover:border-[#9bcddd] hover:shadow-[0_10px_28px_rgba(8,80,120,0.08)] sm:p-5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold tracking-wider text-accent">{item.number}</span>
                    <span aria-hidden="true" className="text-lg text-muted transition group-hover:translate-x-1 group-hover:text-accent">→</span>
                  </div>
                  <h3 className="mt-4 text-base font-semibold text-fg">{item.title}</h3>
                  <p className="mt-1 min-h-10 text-sm leading-5 text-muted">{item.description}</p>
                  <p className="mt-4 text-xs font-semibold text-accent">{item.detail}</p>
                </a>
              ))}
            </section>

            <section id="studio-titles" className="scroll-mt-24 space-y-5">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.16em] text-accent">Your catalogue</p>
                  <h3 className="mt-1 font-display text-2xl font-semibold tracking-tight">Studio Titles</h3>
                  <p className="mt-1 text-sm text-muted">Open a title to continue its submission and review workflow.</p>
                </div>
                <Link to="/workspace" className="text-sm font-semibold text-accent hover:underline">Open title workspace →</Link>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Link to="/submit-film" className="group flex items-start gap-4 rounded-xl border border-[#bcdfea] bg-[#f3fbfe] p-4 transition hover:border-accent">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-white text-xl font-semibold text-accent shadow-sm">+</span>
                  <span>
                    <strong className="block text-sm font-semibold">New Finished Film</strong>
                    <span className="mt-1 block text-sm leading-5 text-muted">Create a title workspace and submit a completed film for independent QC and rights review.</span>
                  </span>
                </Link>
                <Link to="/submit-concept" className="group flex items-start gap-4 rounded-xl border border-line bg-surface p-4 transition hover:border-[#9bcddd]">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-[#f0f8fb] text-xl font-semibold text-accent">✎</span>
                  <span>
                    <strong className="block text-sm font-semibold">Story / Concept</strong>
                    <span className="mt-1 block text-sm leading-5 text-muted">Submit a story or concept through its separate curation workflow.</span>
                  </span>
                </Link>
              </div>

              <div className="rounded-xl border border-line bg-surface p-4 sm:p-5">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h4 className="font-semibold">Finished films</h4>
                    <p className="mt-1 text-xs text-muted">Only titles returned by the authorized Studio account are shown.</p>
                  </div>
                  <label className="w-full sm:w-72">
                    <span className="sr-only">Search studio titles</span>
                    <span className="flex h-10 items-center gap-2 rounded-lg border border-line bg-[#fbfdfe] px-3 focus-within:border-accent">
                      <span aria-hidden="true" className="text-muted">⌕</span>
                      <input value={titleSearch} onChange={(event) => setTitleSearch(event.target.value)} placeholder="Search title, language or year" className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-[#98a5ad]" />
                      {titleSearch ? <button type="button" onClick={() => setTitleSearch("")} className="text-xs font-semibold text-accent">Clear</button> : null}
                    </span>
                  </label>
                </div>
                <div className="mt-5">
                  <TitleList query={titleSearch} empty={titleSearch ? "No authorized studio titles match this search." : "No finished films are currently returned for this studio account."} />
                </div>
              </div>

              <MyStoryConcepts />
            </section>

            <section id="studio-dit" className="scroll-mt-24 space-y-3">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.16em] text-accent">Media operations</p>
                  <h3 className="mt-1 font-display text-2xl font-semibold tracking-tight">Production & DIT</h3>
                  <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">Register camera-card manifests, ingest original media and verify Primary and Recovery copies before DIT sign-off.</p>
                </div>
                <span className="rounded-full border border-[#cde8f3] bg-[#f3fbfe] px-3 py-1.5 text-xs font-semibold text-[#28647a]">OCI Primary + Recovery</span>
              </div>
              <DitAgentDesk actor={actor} />
            </section>

            <section id="studio-members" className="scroll-mt-24 space-y-4 rounded-xl border border-line bg-surface p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.16em] text-accent">Organization</p>
                  <h3 className="mt-1 font-display text-2xl font-semibold tracking-tight">Members & Roles</h3>
                  <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">Manage verified membership, Studio roles and organization access.</p>
                </div>
                <span className="rounded-full border border-line bg-[#fafcfd] px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-muted">Owner / Admin</span>
              </div>
              <StudioMemberDesk actor={actor} />
              <p className="border-t border-line pt-3 text-xs leading-5 text-muted">Invitations, role changes, suspensions and owner transfers are not enabled in this workspace.</p>
            </section>

            <section id="studio-operations" className="scroll-mt-24 space-y-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-accent">Workspace roadmap</p>
                <h3 className="mt-1 font-display text-2xl font-semibold tracking-tight">More studio tools</h3>
                <p className="mt-1 text-sm text-muted">These modules are planned and are not active services yet.</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {comingSoonModules.map(([name, description, number]) => (
                  <article key={name} className="rounded-xl border border-dashed border-[#cbdde5] bg-[#fbfdfe] p-4">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[11px] font-semibold text-[#8aa0ac]">{number}</span>
                      <span className="rounded-full bg-[#edf4f7] px-2 py-1 text-[9px] font-bold uppercase tracking-wider text-[#637d89]">Planned</span>
                    </div>
                    <h4 className="mt-4 text-sm font-semibold">{name}</h4>
                    <p className="mt-1 text-xs leading-5 text-muted">{description}</p>
                  </article>
                ))}
              </div>
            </section>
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}
