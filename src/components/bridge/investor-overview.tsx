import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { getSuperAdminInvestorOverview } from "@/lib/bridge/investor-overview";

function money(paise:string):string {
  const value=Number(paise);
  return Number.isFinite(value) ? `₹${(value/100).toLocaleString("en-IN",{maximumFractionDigits:0})}` : "—";
}
function Metric({label,value,detail}:{label:string;value:string;detail?:string}) {
  return <article className="bridge-stat rounded-sm p-4"><p className="text-xs uppercase tracking-widest text-muted">{label}</p><p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>{detail?<p className="mt-1 text-xs text-muted">{detail}</p>:null}</article>;
}
export function InvestorOverview() {
  const q=useQuery({queryKey:["super-admin-investor-overview"],queryFn:()=>getSuperAdminInvestorOverview(),retry:1,staleTime:30_000});
  if(q.isPending) return <p className="text-sm text-muted">Loading investor overview…</p>;
  if(q.isError||!q.data) return <p role="alert" className="border border-line p-4 text-sm text-accent">Investor metrics unavailable. Values are not inferred.</p>;
  const d=q.data;
  return <div className="space-y-3">
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Metric label="Recorded investor capital" value={money(d.recordedCapitalPaise)} detail="Recorded commitments; not cash received"/>
      <Metric label="Verified captured payments" value={money(d.verifiedCapturedPaymentsPaise)} detail="Captured and verified, net of reversals"/>
      <Metric label="Investor accounts" value={String(d.investorAccounts)} detail={`${d.activeInvestorAccounts} email-verified`}/>
      <Metric label="Investor assignments" value={String(d.investorAssignments)} detail={`${d.assignedTitles} titles assigned`}/>
      <Metric label="Commercial deals" value={String(d.commercialDeals)} detail="Excludes cancelled, rejected, revoked and expired"/>
      <Metric label="Licensed deals" value={String(d.licensedDeals)} detail="Approved, licensed, completed or delivered"/>
      <Metric label="Negotiating deals" value={String(d.negotiatingDeals)} detail="Draft, proposed or pending negotiation"/>
      <Metric label="Buyer network" value={String(d.buyerProspects)} detail="Non-archived prospect records"/>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3 border border-line px-4 py-3">
      <p className="text-xs text-muted">Read-only management view. Investor identities, private notes and individual commitments are not exposed.</p>
      <div className="flex gap-4 text-sm font-semibold"><Link to="/buyer" className="text-accent hover:underline">Buyer network →</Link><Link to="/internal" className="text-accent hover:underline">Access & audit →</Link></div>
    </div>
    <p className="text-xs text-muted">Last source activity: {d.lastUpdatedAt?new Date(d.lastUpdatedAt).toLocaleString("en-IN"):"No activity recorded"}. Operational records only; not audited financial statements or valuation.</p>
  </div>;
}
