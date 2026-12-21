import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import type { BridgeActor } from "@/lib/bridge/session";
import { expressConceptInterest, listMappedConceptsForBuyer } from "@/lib/bridge/story-buyer-mapping";
import { FORMAT_LABEL, type ConceptFormat } from "@/lib/bridge/story-buyer-mapping-logic";

/** Buyer-private original concepts mapped by Super Admin. Never public. */
export function OriginalConceptsForBuyer({ actor }: { actor: BridgeActor }) {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["mapped-concepts", actor.userId], queryFn: () => listMappedConceptsForBuyer() });
  const interest = useMutation({
    mutationFn: (id: string) => expressConceptInterest({ data: { id } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["mapped-concepts"] }),
  });
  const concepts = query.data?.concepts ?? [];
  if (query.isLoading || !concepts.length) return null;
  return (
    <section className="mt-6 space-y-3" aria-label="Original concepts mapped for you">
      <h2 className="font-display text-xl font-semibold">Original concepts mapped for you</h2>
      <p className="text-sm text-muted">{query.data?.rightsNote}</p>
      {concepts.map((c) => (
        <article key={c.id} className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
          <p className="font-medium">{c.titleName}</p>
          <p className="mt-1 text-xs text-muted">
            {c.formatTags.map((f) => FORMAT_LABEL[f as ConceptFormat] ?? f).join(" · ")}
            {c.language ? ` · ${c.language}` : ""}{c.genre.length ? ` · ${c.genre.join(", ")}` : ""}
            {c.creatorName ? ` · by ${c.creatorName}` : ""}
          </p>
          {c.logline ? <p className="mt-3 text-sm leading-relaxed">{c.logline}</p> : null}
          {c.synopsis ? <p className="mt-2 text-sm text-muted">{c.synopsis}</p> : null}
          <div className="mt-4">
            {c.interested ? (
              <p className="text-sm font-medium">Interest expressed — Bridge will follow up on agreement terms.</p>
            ) : (
              <Button size="sm" disabled={interest.isPending} onClick={() => interest.mutate(c.id)}>
                Express interest
              </Button>
            )}
          </div>
        </article>
      ))}
      {interest.isError ? <p className="text-xs text-accent">{String(interest.error)}</p> : null}
    </section>
  );
}
