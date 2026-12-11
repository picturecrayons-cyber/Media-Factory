import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { listAdminBuyerDeals, updateAdminBuyerDeal } from "@/lib/bridge/deals";

type Deal = {
  id: string; title_id: string; title_name: string; buyer_id: string; buyer_name: string;
  buyer_email: string; status: string; territories: string[]; media_rights: string[];
  languages: string[]; window_start: string | null; window_end: string | null;
  is_exclusive: boolean; license_fee: number; currency: string; created_at: string;
};

export function BuyerDealRoom() {
  const qc = useQueryClient();
  const [fees, setFees] = useState<Record<string, string>>({});
  const [models, setModels] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const query = useQuery({
    queryKey: ["bridge-admin-buyer-deals"],
    queryFn: () => listAdminBuyerDeals(),
  });
  const update = useMutation({
    mutationFn: updateAdminBuyerDeal,
    onSuccess: () => {
      toast.success("Deal workflow updated. No license or entitlement was created.");
      void qc.invalidateQueries({ queryKey: ["bridge-admin-buyer-deals"] });
      void qc.invalidateQueries({ queryKey: ["bridge-audit"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Deal update failed"),
  });
  const deals = query.data?.deals ?? [];
  return (
    <section className="space-y-4">
      <div>
        <h2 className="font-display text-2xl font-semibold text-fg">Buyer Deal Room</h2>
        <p className="text-xs text-muted">Review requests and record commercial negotiation. Terms agreed is not a license, payment confirmation or distribution authorization.</p>
      </div>
      {query.isPending ? <p className="text-sm text-muted">Loading buyer deal requests…</p> : null}
      {query.isError ? <p role="alert" className="text-sm text-muted">Deal requests could not be loaded. Refresh to retry.</p> : null}
      {!query.isPending && !query.isError && !deals.length ? <p className="rounded-xl border border-line p-4 text-sm text-muted">No buyer deal requests are waiting.</p> : null}
      {deals.map((deal: Deal) => {
        const fee = fees[deal.id] ?? String(Number(deal.license_fee ?? 0));
        const model = models[deal.id] ?? "FLAT_FEE";
        const note = notes[deal.id] ?? "";
        const send = (decision: "IN_REVIEW" | "NEGOTIATING" | "TERMS_AGREED" | "REJECTED") => {
          update.mutate({ data: {
            dealId: deal.id, expectedStatus: deal.status as "REQUESTED" | "IN_REVIEW" | "NEGOTIATING",
            decision, currency: (deal.currency || "INR") as "INR" | "USD" | "AED" | "GBP" | "EUR",
            ...(decision === "TERMS_AGREED" ? { licenseFee: Number(fee), commercialModel: model as "FLAT_FEE" | "MINIMUM_GUARANTEE" | "REVENUE_SHARE" | "HYBRID" } : {}),
            internalNote: note.trim() || undefined,
          }});
        };
        return (
          <article key={deal.id} className="space-y-3 rounded-xl border border-line bg-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><h3 className="font-semibold text-fg">{deal.title_name}</h3><p className="text-xs text-muted">{deal.buyer_name} · {deal.buyer_email}</p></div>
              <span className="rounded-full border border-line px-2 py-1 text-xs">{deal.status.replaceAll("_", " ")}</span>
            </div>
            <p className="text-xs text-muted">{deal.territories.join(", ")} · {deal.media_rights.join(", ")} · {deal.languages.join(", ")}</p>
            <p className="text-xs text-muted">{deal.window_start ?? "Start unspecified"} – {deal.window_end ?? "End unspecified"} · {deal.is_exclusive ? "Exclusive requested" : "Non-exclusive requested"}</p>
            {["REQUESTED", "IN_REVIEW", "NEGOTIATING"].includes(deal.status) ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {deal.status === "NEGOTIATING" ? <>
                  <label className="space-y-1 text-xs"><span className="text-muted">Agreed fee</span><input type="number" min="0" step="0.01" value={fee} onChange={(e) => setFees((v) => ({ ...v, [deal.id]: e.target.value }))} className="w-full rounded-lg border border-line bg-elevated px-3 py-2" /></label>
                  <label className="space-y-1 text-xs"><span className="text-muted">Commercial model</span><select value={model} onChange={(e) => setModels((v) => ({ ...v, [deal.id]: e.target.value }))} className="w-full rounded-lg border border-line bg-elevated px-3 py-2"><option value="FLAT_FEE">Flat fee</option><option value="MINIMUM_GUARANTEE">Minimum guarantee</option><option value="REVENUE_SHARE">Revenue share</option><option value="HYBRID">Hybrid</option></select></label>
                </> : null}
                <label className="space-y-1 text-xs sm:col-span-2"><span className="text-muted">Internal negotiation note</span><textarea value={note} onChange={(e) => setNotes((v) => ({ ...v, [deal.id]: e.target.value }))} maxLength={2000} rows={2} className="w-full rounded-lg border border-line bg-elevated px-3 py-2" /></label>
                <div className="flex flex-wrap gap-2 sm:col-span-2">
                  {deal.status === "REQUESTED" ? <Button disabled={update.isPending} onClick={() => send("IN_REVIEW")}>Start review</Button> : null}
                  {deal.status === "IN_REVIEW" ? <Button disabled={update.isPending} onClick={() => send("NEGOTIATING")}>Start negotiation</Button> : null}
                  {deal.status === "NEGOTIATING" ? <Button disabled={update.isPending || !fee || Number(fee) < 0} onClick={() => send("TERMS_AGREED")}>Record terms agreed</Button> : null}
                  <Button variant="outline" disabled={update.isPending} onClick={() => send("REJECTED")}>Reject request</Button>
                </div>
              </div>
            ) : <p className="text-xs text-muted">Recorded fee: {deal.currency} {deal.license_fee}. This record does not grant rights or delivery.</p>}
          </article>
        );
      })}
    </section>
  );
}
