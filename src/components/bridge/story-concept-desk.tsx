import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  listPendingStoryConcepts,
  listStoryConceptPayments,
} from "@/lib/bridge/story-concept-api";
import { listMappableBuyers, mapConceptToBuyers, reviewStoryConcept } from "@/lib/bridge/story-buyer-mapping";
import { CONCEPT_FORMATS, FORMAT_LABEL, type ConceptFormat } from "@/lib/bridge/story-buyer-mapping-logic";

const STATUS_LABEL: Record<string, string> = {
  PENDING: "Pending",
  UNDER_REVIEW: "Under review",
  APPROVED: "Shortlisted",
  REJECTED: "Rejected",
  INTRODUCED_TO_BUYERS: "Mapped to buyers",
};


function BuyerMappingPanel({ conceptId, status }: { conceptId: string; status: string }) {
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const [formats, setFormats] = useState<ConceptFormat[]>(["original_film"]);
  const [selected, setSelected] = useState<string[]>([]);
  const [allApproved, setAllApproved] = useState(false);
  const buyersQ = useQuery({ queryKey: ["mappable-buyers"], queryFn: () => listMappableBuyers(), retry: 1 });
  const invalidate = () => { void qc.invalidateQueries({ queryKey: ["admin-story-concepts"] }); };
  const review = useMutation({
    mutationFn: (decision: "shortlist" | "reject" | "request_info") =>
      reviewStoryConcept({ data: { id: conceptId, decision, note: note || undefined } }),
    onSuccess: invalidate,
  });
  const map = useMutation({
    mutationFn: () => mapConceptToBuyers({ data: { id: conceptId, buyerUserIds: selected, allApproved, formatTags: formats } }),
    onSuccess: invalidate,
  });
  const buyers = buyersQ.data?.buyers ?? [];
  return (
    <div className="mt-4 space-y-3 border-t border-line pt-4">
      <label className="block text-xs text-muted">Review note / reason (required for reject &amp; request info)
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2}
          className="mt-1 w-full rounded-lg border border-line bg-transparent p-2 text-sm text-fg" />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={review.isPending} onClick={() => review.mutate("shortlist")}>Shortlist</Button>
        <Button size="sm" variant="outline" disabled={review.isPending} onClick={() => review.mutate("request_info")}>Request more info</Button>
        <Button size="sm" variant="outline" disabled={review.isPending} onClick={() => review.mutate("reject")}>Reject with reason</Button>
      </div>
      {(status === "APPROVED" || status === "INTRODUCED_TO_BUYERS") && (
        <div className="space-y-2">
          <p className="text-xs font-medium">Map to Buyers — original series / film / documentary</p>
          <div className="flex flex-wrap gap-2">
            {CONCEPT_FORMATS.map((f) => (
              <button key={f} type="button" aria-pressed={formats.includes(f)}
                onClick={() => setFormats((cur) => cur.includes(f) ? cur.filter((x) => x !== f) : [...cur, f])}
                className={`rounded-full border px-3 py-1 text-xs ${formats.includes(f) ? "border-accent text-accent" : "border-line text-muted"}`}>
                {FORMAT_LABEL[f]}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={allApproved} onChange={(e) => setAllApproved(e.target.checked)} />
            All approved buyers ({buyers.length})
          </label>
          {!allApproved && buyers.map((b) => (
            <label key={b.userId} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={selected.includes(b.userId)}
                onChange={(e) => setSelected((cur) => e.target.checked ? [...cur, b.userId] : cur.filter((x) => x !== b.userId))} />
              {b.name}
            </label>
          ))}
          {!buyers.length && <p className="text-xs text-muted">No approved buyer accounts yet — invite/approve buyers first.</p>}
          <Button size="sm" disabled={map.isPending || !formats.length || (!allApproved && !selected.length)}
            onClick={() => map.mutate()}>Map to Buyers</Button>
          {map.isSuccess ? <p className="text-xs">Mapped to {map.data.mapped} buyer(s). Creator + buyers notified.</p> : null}
        </div>
      )}
      {review.isError ? <p className="text-xs text-accent">{String(review.error)}</p> : null}
      {map.isError ? <p className="text-xs text-accent">{String(map.error)}</p> : null}
    </div>
  );
}

export function StoryConceptDesk() {
  const query = useQuery({
    queryKey: ["admin-story-concepts"],
    queryFn: () => listPendingStoryConcepts(),
  });
  const paymentsQ = useQuery({
    queryKey: ["admin-story-concept-payments"],
    queryFn: () => listStoryConceptPayments(),
    retry: 1,
  });


  if (query.isLoading) {
    return <p className="text-sm text-muted">Loading story concepts…</p>;
  }

  if (query.isError) {
    return (
      <div className="rounded-2xl border border-line bg-surface p-6 text-sm">
        Unable to load story concepts. Confirm migration is applied and you have staff access.
      </div>
    );
  }

  const concepts = query.data?.concepts ?? [];

  return (
    <section className="space-y-4">
      <div>
        <h3 className="font-display text-2xl font-semibold">Story / Concept curation</h3>
        <p className="mt-1 text-sm text-muted">
          Review submissions before any buyer or investor introduction. Nothing auto-publishes to Loop.
        </p>
      </div>

      {!concepts.length ? (
        <div className="rounded-2xl border border-dashed border-line p-6 text-sm text-muted">
          No concepts in queue.
        </div>
      ) : (
        <div className="space-y-3">
          {concepts.map((c) => (
            <article
              key={c.id}
              className="rounded-2xl border border-line bg-surface p-4 sm:p-5"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{(c as { titleName?: string }).titleName ?? "Untitled"}</p>
                  <p className="mt-1 text-xs text-muted">
                    {STATUS_LABEL[c.curation_status] ?? c.curation_status}
                    {c.created_at ? ` · ${new Date(c.created_at).toLocaleDateString()}` : ""}
                  </p>
                  {c.logline ? (
                    <p className="mt-3 text-sm leading-relaxed text-fg/90">{c.logline}</p>
                  ) : null}
                  {c.genre?.length ? (
                    <p className="mt-2 text-xs text-muted">{c.genre.join(" · ")}</p>
                  ) : null}
                  <p className="mt-2 text-xs text-muted">
                    {c.submissionSource === "creator_paid"
                      ? `Paid creator submission${c.paymentAmountPaise ? ` · ₹${(c.paymentAmountPaise / 100).toLocaleString("en-IN")}` : ""}${c.paymentStatus ? ` · payment ${c.paymentStatus}` : ""}${c.creditStatus ? ` · credit ${c.creditStatus}` : ""}${c.providerPaymentId ? ` · ${c.providerPaymentId}` : ""}`
                      : c.submissionSource === "internal"
                        ? "Internal submission"
                        : "Studio submission"}
                  </p>
                </div>
                <Link
                  to="/title/$id"
                  params={{ id: c.title_id }}
                  className="shrink-0 rounded-full border border-line px-3.5 py-1.5 text-xs text-muted hover:border-line-strong hover:text-fg"
                >
                  Open title
                </Link>
              </div>

              <BuyerMappingPanel conceptId={c.id} status={c.curation_status} />
            </article>
          ))}
        </div>
      )}

      <div className="pt-2">
        <h4 className="font-display text-lg font-semibold">Creator submission payments & credits</h4>
        <p className="mt-1 text-sm text-muted">
          Payment, credit and submission linkage for support and refund decisions. Refunds are recorded manually — nothing auto-refunds.
        </p>
        {paymentsQ.isPending ? (
          <p className="mt-3 text-sm text-muted">Loading payments…</p>
        ) : paymentsQ.isError ? (
          <p className="mt-3 text-sm text-muted">Payments unavailable (migration may not be applied yet).</p>
        ) : !paymentsQ.data.payments.length ? (
          <p className="mt-3 rounded-2xl border border-dashed border-line p-4 text-sm text-muted">No creator story payments yet.</p>
        ) : (
          <div className="mt-3 space-y-2">
            {paymentsQ.data.payments.map((pay) => (
              <article key={pay.paymentId} className="rounded-xl border border-line bg-surface p-4 text-sm">
                <p className="font-medium">
                  {pay.amountLabel} · {pay.paymentStatus}
                  {pay.creditStatus ? ` · credit ${pay.creditStatus}` : " · no credit granted"}
                </p>
                <p className="mt-1 text-xs text-muted">
                  {pay.displayName ?? pay.userId}{pay.email ? ` · ${pay.email}` : ""}
                  {pay.providerPaymentId ? ` · ${pay.providerPaymentId}` : ""}
                  {pay.titleName ? ` · submitted: ${pay.titleName}` : pay.creditStatus === "available" ? " · credit not yet used" : ""}
                  {pay.createdAt ? ` · ${new Date(pay.createdAt).toLocaleString()}` : ""}
                </p>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
