import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/media-storage")({
  head: () => ({
    meta: [
      { title: "My Storage | Crayons Bridge" },
      { name: "description", content: "Open your Crayons Bridge film library and manage stored media assets for your titles." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: MyStorage,
});

function MyStorage() {
  return (
    <RequireBridge allow="creator_studio">
      {(actor) => (
        <BridgeShell actor={actor} title="My Storage">
          <StorageWorkspace actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function StorageWorkspace({ actor }: { actor: BridgeActor }) {
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
        <p className="text-xs font-semibold uppercase tracking-wide text-accent">Crayons Bridge cloud storage</p>
        <h2 className="mt-2 font-display text-xl font-semibold">Your film files, organised by title.</h2>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-muted">
          Open a film to upload, review and manage its stored masters, trailers, artwork, subtitles and supporting files.
          Files remain protected by your account and title permissions.
        </p>
      </section>
      <section aria-labelledby="storage-library-heading" className="space-y-3">
        <div>
          <h2 id="storage-library-heading" className="font-display text-lg font-semibold">Your film library</h2>
          <p className="mt-1 text-sm text-muted">Choose a title to open its Files workspace.</p>
        </div>
        <TitleList
          actor={actor}
          empty="No film records are available for this account yet. Create or submit a film first to organise its media files here."
        />
      </section>
      <p className="text-xs leading-5 text-muted">
        Storage usage totals, standalone folders and plan purchasing are not shown until those account-level storage features are available and verified.
      </p>
    </div>
  );
}
