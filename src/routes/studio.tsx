import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";
import { StudioMemberDesk } from "@/components/bridge/studio-member-desk";

export const Route = createFileRoute("/studio")({ component: Studio });
type Panel = "films" | "stories" | "deliveries" | "members";
const PANELS: Array<{ id: Panel; label: string }> = [
  { id: "films", label: "Films" },
  { id: "stories", label: "Stories" },
  { id: "deliveries", label: "Deliveries" },
  { id: "members", label: "Members" },
];

function Studio() {
  const [panel, setPanel] = useState<Panel>("films");
  return (
    <RequireBridge allow="studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Studio">
          <div className="mx-auto flex min-h-[620px] max-w-7xl flex-col gap-4">
            <nav aria-label="Studio commands" className="flex flex-wrap gap-2 border-b border-line pb-3">
              {PANELS.map((item) => (
                <button key={item.id} type="button" onClick={() => setPanel(item.id)}
                  aria-pressed={panel === item.id}
                  className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${panel === item.id ? "bg-accent text-bg" : "border border-line text-muted hover:text-fg"}`}>
                  {item.label}
                </button>
              ))}
            </nav>
            {panel === "films" ? (
              <section className="min-h-0 flex-1 rounded-xl border border-line bg-surface p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-display text-xl font-semibold">Films</h2>
                  <Link to="/submit-film" className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-bg">＋ Submit Film</Link>
                </div>
                <TitleList empty="No films submitted." />
              </section>
            ) : null}
            {panel === "stories" ? (
              <section className="min-h-0 flex-1 rounded-xl border border-line bg-surface p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-display text-xl font-semibold">Stories</h2>
                  <Link to="/submit-concept" className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-bg">＋ Submit Story</Link>
                </div>
                <MyStoryConcepts />
              </section>
            ) : null}
            {panel === "deliveries" ? (
              <section className="min-h-0 flex-1 rounded-xl border border-line bg-surface p-4">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h2 className="font-display text-xl font-semibold">Deliveries</h2>
                  <Link to="/deliveries" className="text-sm font-semibold text-accent">Open deliveries →</Link>
                </div>
                <p className="text-sm text-muted">Delivery status</p>
              </section>
            ) : null}
            {panel === "members" ? (
              <section className="min-h-0 flex-1 rounded-xl border border-line bg-surface p-4">
                <h2 className="mb-3 font-display text-xl font-semibold">Members</h2>
                <StudioMemberDesk />
              </section>
            ) : null}
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}
