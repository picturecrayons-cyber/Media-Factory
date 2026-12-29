import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitleList } from "@/components/bridge/title-desk";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/storage")({ component: StorageWorkspace });

function StorageWorkspace() {
  return (
    <RequireBridge allow="creator_studio">
      {(actor) => <BridgeShell actor={actor} title={actor.accountType === "studio" ? "Studio Storage" : "My Storage"}>
        <StorageHome actor={actor} />
      </BridgeShell>}
    </RequireBridge>
  );
}

function StorageHome({ actor }: { actor: BridgeActor }) {
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <section className="rounded-2xl border border-line bg-surface p-5">
        <p className="text-xs font-semibold uppercase tracking-wide text-accent">Oracle Cloud Infrastructure</p>
        <h2 className="mt-1 font-display text-xl font-semibold">Title-linked media storage</h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted">
          Open one of your authorised titles to upload, verify and retrieve its media assets through Bridge’s server-authorised OCI workflow. Access is checked against your account and title permissions.
        </p>
        <p className="mt-3 text-xs leading-relaxed text-muted">
          Storage plan allocation, organisation quota, usage metering and subscription billing are not yet available in this workspace. No capacity or recovery entitlement is implied. Primary/Recovery verification remains a separate release gate.
        </p>
      </section>
      <section className="space-y-3">
        <div>
          <h2 className="font-display text-lg font-semibold">Your authorised titles</h2>
          <p className="text-sm text-muted">Select a title to open its asset register and available upload/retrieval actions.</p>
        </div>
        <TitleList actor={actor} empty="No titles are currently available to this account. Create or receive an authorised title before uploading media." />
      </section>
    </div>
  );
}
