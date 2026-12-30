import { useQuery } from "@tanstack/react-query";
import { listMyInvestorDeals } from "@/lib/bridge/investor-deal";
import { investorDealStageLabel } from "@/lib/bridge/investor-deal-workflow";

export function InvestorDealPipeline() {
  const dealsQ = useQuery({
    queryKey: ["bridge-investor-deal-pipeline"],
    queryFn: () => listMyInvestorDeals(),
    retry: 1,
  });
  if (dealsQ.isPending) return <p className="text-sm text-muted">Loading your Bridge deal pipeline…</p>;
  if (dealsQ.isError) return <p role="alert" className="text-sm text-muted">Your deal pipeline is unavailable. No investment status is assumed.</p>;
  const deals = dealsQ.data.deals;
  return (
    <section className="space-y-3 rounded-2xl border border-line bg-surface p-4">
      <div>
        <h3 className="font-display text-xl font-semibold">Investment progress</h3>
        <p className="mt-1 text-xs text-muted">Interest, diligence, documents and funding are shown as separate stages. An enquiry is not an accepted investment.</p>
      </div>
      {!deals.length ? <p className="text-sm text-muted">No investment opportunities have entered a tracked deal process for this account yet.</p> : (
        <div className="space-y-3">
          {deals.map((deal) => (
            <article key={deal.id} className="rounded-xl border border-line p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div><p className="font-semibold">{deal.titleName}</p><p className="text-xs text-muted">Updated {new Date(deal.updatedAt).toLocaleDateString("en-IN")}</p></div>
                <span className="rounded-full border border-line px-2 py-1 text-xs font-semibold">{investorDealStageLabel(deal.stage)}</span>
              </div>
              {deal.proposalAmountPaise != null ? <p className="mt-2 text-sm">Proposal: ₹{Math.round(deal.proposalAmountPaise / 100).toLocaleString("en-IN")}</p> : null}
              {deal.investmentReference ? <p className="text-xs text-muted">Reference: {deal.investmentReference}</p> : null}
              {deal.stage === "FUNDED" && deal.verifiedFundingAmountPaise != null
                ? <p className="mt-1 text-sm font-semibold">Funding verified: ₹{Math.round(deal.verifiedFundingAmountPaise / 100).toLocaleString("en-IN")}</p>
                : null}
              {deal.stage === "AGREEMENT_EXECUTED" || deal.stage === "FUNDING_PENDING"
                ? <p className="mt-1 text-xs text-muted">Executed agreement recorded. Funding remains a separate verification step.</p>
                : null}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
