import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { getBridgeSession } from "@/lib/bridge/session";
import { getDitWorkspace } from "@/lib/bridge/dit-agent";

export const Route = createFileRoute("/media-storage/workspace")({ component: MediaStorageWorkspace });

function MediaStorageWorkspace() {
  return (
    <RequireBridge allow="workspace">
      {(actor) => <BridgeShell actor={actor} title="Media Cloud Storage">
        <StorageBody actor={actor} />
      </BridgeShell>}
    </RequireBridge>
  );
}

function StorageBody({ actor }: { actor: { userId: string; accountType: string; internalRole: string | null } }) {
  const session = useQuery({ queryKey: ["bridge-session"], queryFn: () => getBridgeSession() });
  const dit = useQuery({
    queryKey: ["bridge-storage-dit-scope", actor.userId],
    queryFn: () => getDitWorkspace(),
    enabled: actor.accountType === "studio" && !actor.internalRole,
    retry: false,
  });
  const canSeeDit = actor.accountType === "studio" && !actor.internalRole && Boolean(dit.data?.organizationId);

  return (
    <main className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm text-muted">Authorized media workspace</p>
          <h2 className="font-display text-2xl font-semibold">Media Cloud Storage</h2>
          <p className="mt-1 text-sm text-muted">Storage views are limited to media records the signed-in account is authorized to access.</p>
        </div>
        <Link to={actor.accountType === "studio" ? "/studio" : actor.accountType === "buyer" ? "/buyer" : "/creator"} className="rounded-lg border border-line px-3 py-2 text-sm font-semibold hover:border-accent">Back to Dashboard</Link>
      </div>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Storage sections">
        <article className="rounded-xl border border-line bg-surface p-4">
          <h3 className="font-semibold">My Storage</h3>
          <p className="mt-1 text-sm text-muted">Your title-owned assets and storage access.</p>
        </article>
        {canSeeDit ? <article className="rounded-xl border border-line bg-surface p-4">
          <h3 className="font-semibold">Studio Storage</h3>
          <p className="mt-1 text-sm text-muted">Studio organization scope resolved by the DIT service.</p>
        </article> : null}
        <article className="rounded-xl border border-line bg-surface p-4">
          <h3 className="font-semibold">Uploads</h3>
          <p className="mt-1 text-sm text-muted">Existing title asset uploads remain available in their title workspace.</p>
        </article>
        <article className="rounded-xl border border-line bg-surface p-4">
          <h3 className="font-semibold">Media Library</h3>
          <p className="mt-1 text-sm text-muted">Browse assets through authorized title records.</p>
        </article>
        <article className="rounded-xl border border-line bg-surface p-4">
          <h3 className="font-semibold">Storage Usage</h3>
          <p className="mt-1 text-sm text-muted">Account-level totals will appear when usage metering is connected.</p>
        </article>
        <article className="rounded-xl border border-line bg-surface p-4">
          <h3 className="font-semibold">Access Activity</h3>
          <p className="mt-1 text-sm text-muted">Download and access logs remain available through authorized title workflows.</p>
        </article>
      </section>

      <section className="rounded-xl border border-line bg-surface p-5 space-y-3">
        <h3 className="font-semibold">Storage service status</h3>
        <p className="text-sm text-muted">This workspace currently reuses Bridge title permissions and the existing Oracle OCI storage services. Account-wide object listing, aggregate usage and storage-plan enforcement are not yet exposed as a single service. No separate uploader, public bucket or direct object-key browser is provided.</p>
        {actor.accountType === "studio" ? <Link to="/dit-agent" className="inline-flex rounded-full border border-line px-4 py-2 text-sm font-semibold">Open DIT Agent →</Link> : null}
        <Link to="/workspace" className="inline-flex rounded-full border border-line px-4 py-2 text-sm font-semibold">Open authorized Title Library →</Link>
      </section>
    </main>
  );
}
