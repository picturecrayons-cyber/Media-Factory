import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { listChannelBoard } from "@/lib/bridge/channel-listings";
import {
  advanceInvestorDeal,
  createInvestorDealFromEnquiry,
  listAdminInvestorDeals,
} from "@/lib/bridge/investor-deal";
import {
  INVESTOR_DEAL_STAGES,
  investorDealStageLabel,
  type InvestorDealStage,
} from "@/lib/bridge/investor-deal-workflow";

export function InvestorDealDesk() {
  const qc = useQueryClient();
  const boardQ = useQuery({ queryKey: ["channel-board"], queryFn: () => listChannelBoard(), retry: 1 });
  const dealsQ = useQuery({ queryKey: ["admin-investor-deals"], queryFn: () => listAdminInvestorDeals(), retry: 1 });
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [stages, setStages] = useState<Record<string, InvestorDealStage>>({});
  const [agreementDocs, setAgreementDocs] = useState<Record<string, string>>({});
  const [termSheetDocs, setTermSheetDocs] = useState<Record<string, string>>({});
  const [fundingRefs, setFundingRefs] = useState<Record<string, string>>({});
  const [fundingAmounts, setFundingAmounts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["admin-investor-deals"] }),
      qc.invalidateQueries({ queryKey: ["channel-board"] }),
      qc.invalidateQueries({ queryKey: ["bridge-investor-deal-pipeline"] }),
    ]);
  };
  const create = useMutation({
    mutationFn: (enquiryId: string) => createInvestorDealFromEnquiry({
      data: { enquiryId, note: "Investor enquiry accepted into Bridge diligence queue." },
    }),
    onSuccess: () => { setError(null); void refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Could not create investor deal"),
  });
  const advance = useMutation({
    mutationFn: (dealId: string) => {
      const stage = stages[dealId] ?? "DUE_DILIGENCE";
      const note = notes[dealId]?.trim() ?? "";
      const amount = fundingAmounts[dealId]?.trim();
      return advanceInvestorDeal({ data: {
        dealId, to: stage, note,
        ...(agreementDocs[dealId]?.trim() ? { executedAgreementDocumentId: agreementDocs[dealId].trim() } : {}),
        ...(termSheetDocs[dealId]?.trim() ? { termSheetDocumentId: termSheetDocs[dealId].trim() } : {}),
        ...(fundingRefs[dealId]?.trim() ? { fundingEvidenceReference: fundingRefs[dealId].trim() } : {}),
        ...(amount ? { verifiedFundingAmountPaise: Math.round(Number(amount) * 100) } : {}),
      }});
    },
    onSuccess: () => { setError(null); void refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Investor deal update failed"),
  });

  if (boardQ.isPending || dealsQ.isPending) return <p className="text-sm text-muted">Loading investor deal workspace…</p>;
  if (boardQ.isError || dealsQ.isError || !boardQ.data.available) {
    return <p role="alert" className="text-sm text-muted">Investor deal workspace is unavailable. No enquiry or investment state is assumed.</p>;
  }
  const investorEnquiries = boardQ.data.enquiries.filter((e) => e.channel === "investor");
  const deals = dealsQ.data.deals;

  return (
    <section className="space-y-4 rounded-2xl border border-line bg-surface p-4">
      <div>
        <h3 className="font-display text-xl font-semibold">Investor deal management</h3>
        <p className="mt-1 text-xs text-muted">Convert an approved investor enquiry into a tracked process. No stage change accepts an investment, signs an agreement or moves money.</p>
      </div>
      {error ? <p role="alert" className="text-sm text-accent">{error}</p> : null}
      <div className="space-y-2">
        <h4 className="text-sm font-semibold">New investor enquiries ({investorEnquiries.length})</h4>
        {investorEnquiries.map((enquiry) => (
          <div key={enquiry.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3">
            <div><p className="text-sm font-semibold">{enquiry.titleName}</p><p className="text-xs text-muted">{enquiry.enquirerName ?? "Investor"} · {new Date(enquiry.createdAt).toLocaleDateString("en-IN")}</p><p className="mt-1 text-sm">{enquiry.message}</p></div>
            <Button size="sm" disabled={create.isPending} onClick={() => create.mutate(enquiry.id)}>Start diligence</Button>
          </div>
        ))}
        {!investorEnquiries.length ? <p className="text-sm text-muted">No investor enquiries are waiting.</p> : null}
      </div>
      <div className="space-y-3 border-t border-line pt-3">
        <h4 className="text-sm font-semibold">Tracked deals ({deals.length})</h4>
        {deals.map((deal) => (
          <article key={deal.id} className="space-y-2 rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><p className="text-sm font-semibold">{deal.titleName}</p><p className="text-xs text-muted">{deal.investorName ?? deal.investorEmail ?? deal.investorUserId}</p></div>
              <span className="rounded-full border border-line px-2 py-1 text-xs">{investorDealStageLabel(deal.stage)}</span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="text-xs text-muted">Next stage
                <select className="mt-1 h-9 w-full rounded-lg border border-line-strong bg-elevated px-2 text-sm"
                  value={stages[deal.id] ?? deal.stage} onChange={(e) => setStages((s) => ({ ...s, [deal.id]: e.target.value as InvestorDealStage }))}>
                  {INVESTOR_DEAL_STAGES.map((stage) => <option key={stage} value={stage}>{investorDealStageLabel(stage)}</option>)}
                </select>
              </label>
              <label className="text-xs text-muted">Audit note (required)
                <input className="mt-1 h-9 w-full rounded-lg border border-line-strong bg-elevated px-2 text-sm"
                  value={notes[deal.id] ?? ""} onChange={(e) => setNotes((s) => ({ ...s, [deal.id]: e.target.value }))} placeholder="What was reviewed or decided?" />
              </label>
              <label className="text-xs text-muted">Term-sheet document reference
                <input className="mt-1 h-9 w-full rounded-lg border border-line-strong bg-elevated px-2 text-sm"
                  value={termSheetDocs[deal.id] ?? ""} onChange={(e) => setTermSheetDocs((s) => ({ ...s, [deal.id]: e.target.value }))} />
              </label>
              <label className="text-xs text-muted">Executed agreement document reference
                <input className="mt-1 h-9 w-full rounded-lg border border-line-strong bg-elevated px-2 text-sm"
                  value={agreementDocs[deal.id] ?? deal.executedAgreementDocumentId ?? ""} onChange={(e) => setAgreementDocs((s) => ({ ...s, [deal.id]: e.target.value }))} />
              </label>
              <label className="text-xs text-muted">Funding evidence reference (reconciled only)
                <input className="mt-1 h-9 w-full rounded-lg border border-line-strong bg-elevated px-2 text-sm"
                  value={fundingRefs[deal.id] ?? ""} onChange={(e) => setFundingRefs((s) => ({ ...s, [deal.id]: e.target.value }))} />
              </label>
              <label className="text-xs text-muted">Verified funding amount (₹)
                <input inputMode="decimal" className="mt-1 h-9 w-full rounded-lg border border-line-strong bg-elevated px-2 text-sm"
                  value={fundingAmounts[deal.id] ?? ""} onChange={(e) => setFundingAmounts((s) => ({ ...s, [deal.id]: e.target.value }))} />
              </label>
            </div>
            <Button size="sm" disabled={advance.isPending || ["FUNDED","DECLINED","WITHDRAWN"].includes(deal.stage)}
              onClick={() => advance.mutate(deal.id)}>Save stage</Button>
          </article>
        ))}
        {!deals.length ? <p className="text-sm text-muted">No investor deals have been created yet.</p> : null}
      </div>
    </section>
  );
}
