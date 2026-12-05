import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  authorizeLoopPromotionalPublication,
  getLoopPromotionalPublication,
  revokeLoopPromotionalPublication,
} from "@/lib/bridge/promotional-publication";
import { hasPermission } from "@/lib/bridge/rbac";
import type { BridgeActor } from "@/lib/bridge/session";

export function PromotionalPublicationControls({
  titleId,
  actor,
}: {
  titleId: string;
  actor: BridgeActor;
}) {
  const queryClient = useQueryClient();
  const queryKey = ["loop-promotional-publication", titleId];
  const canPublish = hasPermission(actor, "loop.publish");
  const canRevoke = hasPermission(actor, "loop.revoke");
  const publication = useQuery({
    queryKey,
    queryFn: () => getLoopPromotionalPublication({ data: { bridgeTitleId: titleId } }),
    enabled: canPublish || canRevoke,
  });
  const publish = useMutation({
    mutationFn: () => authorizeLoopPromotionalPublication({ data: { bridgeTitleId: titleId } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  });
  const revoke = useMutation({
    mutationFn: () => revokeLoopPromotionalPublication({ data: { bridgeTitleId: titleId } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  });

  if (!canPublish && !canRevoke) return null;
  const busy = publish.isPending || revoke.isPending;
  const status = publication.data?.status?.toUpperCase();

  return (
    <section className="rounded-lg border border-amber-500/30 bg-amber-950/10 p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Loop · Coming Soon poster</h3>
          <p className="text-xs text-muted-foreground">
            Poster-only public listing. No trailer or film playback is enabled.
          </p>
        </div>
        <span className="text-xs font-mono">{publication.isPending ? "Checking…" : status ?? "NOT PUBLISHED"}</span>
      </div>
      {publication.isError ? <p role="alert" className="text-xs text-red-400">{publication.error.message}</p> : null}
      {publish.isError ? <p role="alert" className="text-xs text-red-400">{publish.error.message}</p> : null}
      {revoke.isError ? <p role="alert" className="text-xs text-red-400">{revoke.error.message}</p> : null}
      {status === "AUTHORIZED" && !publication.data?.revokedAt ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => revoke.mutate()}
          className="rounded-md border border-red-500/40 px-3 py-2 text-xs font-semibold text-red-300 disabled:opacity-50"
        >
          {revoke.isPending ? "Revoking…" : "Revoke Coming Soon listing"}
        </button>
      ) : (
        <button
          type="button"
          disabled={busy || publication.isPending}
          onClick={() => publish.mutate()}
          className="rounded-md bg-amber-400 px-3 py-2 text-xs font-semibold text-black disabled:opacity-50"
        >
          {publish.isPending ? "Checking rights and poster…" : "Publish poster to Loop"}
        </button>
      )}
    </section>
  );
}
