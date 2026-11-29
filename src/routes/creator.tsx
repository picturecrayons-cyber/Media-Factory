import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import { MyStoryConcepts } from "@/components/bridge/my-story-concepts";

export const Route = createFileRoute("/creator")({ component: Creator });
type Panel = "films" | "stories";

function Creator() {
  const [panel, setPanel] = useState<Panel>("films");
  return (
    <RequireBridge allow="creator">
      {(actor) => (
        <BridgeShell actor={actor} title="Creator">
          <div className="mx-auto flex min-h-[620px] max-w-7xl flex-col gap-4">
            <nav aria-label="Creator commands" className="flex gap-2 border-b border-line pb-3">
              {(["films", "stories"] as const).map((item) => (
                <button key={item} type="button" onClick={() => setPanel(item)}
                  aria-pressed={panel === item}
                  className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${panel === item ? "bg-accent text-bg" : "border border-line text-muted hover:text-fg"}`}>
                  {item === "films" ? "My Films" : "My Stories"}
                </button>
              ))}
            </nav>
            {panel === "films" ? (
              <section className="min-h-0 flex-1 rounded-xl border border-line bg-surface p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-display text-xl font-semibold">My Films</h2>
                  <Link to="/submit-film" className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-bg">＋ Submit Film</Link>
                </div>
                <TitleList empty="No films submitted." />
              </section>
            ) : null}
            {panel === "stories" ? (
              <section className="min-h-0 flex-1 rounded-xl border border-line bg-surface p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-display text-xl font-semibold">My Stories</h2>
                  <Link to="/submit-concept" className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-bg">＋ Submit Story</Link>
                </div>
                <MyStoryConcepts />
              </section>
            ) : null}
          </div>
        </BridgeShell>
      )}
    </RequireBridge>
  );
}
