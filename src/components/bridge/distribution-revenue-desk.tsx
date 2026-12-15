import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { listDistributionRevenue, saveDistributionChannelSchedule } from "@/lib/bridge/revenue-schedule";
import { hasPermission } from "@/lib/bridge/rbac";
import type { BridgeActor } from "@/lib/bridge/session";

const money = (minor: string) => {
  const amount = Number(minor);
  return Number.isSafeInteger(amount)
    ? new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(amount / 100)
    : "Multi-currency / see source records";
};

export function DistributionRevenueDesk({ actor }: { actor: BridgeActor }) {
  const queryClient = useQueryClient();
  const canConfigure = hasPermission(actor, "finance.configure");
  const query = useQuery({
    queryKey: ["distribution-revenue-schedule"],
    queryFn: () => listDistributionRevenue(),
  });
  const [channelKey, setChannelKey] = useState("");
  const [channelName, setChannelName] = useState("");
  const [channelType, setChannelType] = useState("OTHER");
  const [cadence, setCadence] = useState("CONTRACT_DEFINED");
  const [status, setStatus] = useState("NOT_CONFIGURED");
  const [sourceReference, setSourceReference] = useState("");
  const [estimateDelay, setEstimateDelay] = useState("");
  const [paymentDelay, setPaymentDelay] = useState("");
  const [weekday, setWeekday] = useState("");
  const [currency, setCurrency] = useState("");
  const mutation = useMutation({
    mutationFn: saveDistributionChannelSchedule,
    onSuccess: async () => {
      toast.success("Channel schedule saved");
      setChannelKey(""); setChannelName(""); setSourceReference("");
      await queryClient.invalidateQueries({ queryKey: ["distribution-revenue-schedule"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Could not save schedule"),
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    mutation.mutate({ data: {
      channelKey, channelName, channelType: channelType as "SVOD" | "AVOD" | "TVOD" | "BROADCAST" | "AGGREGATOR" | "FIXED_FEE" | "OTHER",
      reportingCadence: cadence as "MONTHLY" | "QUARTERLY" | "FIXED_FEE" | "CONTRACT_DEFINED",
      estimateDelayDays: estimateDelay === "" ? null : Number(estimateDelay),
      paymentDelayDays: paymentDelay === "" ? null : Number(paymentDelay),
      paymentWeekday: weekday === "" ? null : Number(weekday),
      currency: currency.trim() ? currency.trim().toUpperCase() : null,
      scheduleStatus: status as "REFERENCE_ONLY" | "CONTRACT_CONFIRMED" | "NOT_CONFIGURED" | "INACTIVE",
      sourceReference: sourceReference.trim() || null, effectiveFrom: null, effectiveTo: null,
    }});
  }
  if (query.isPending) return <section className="rounded-2xl border border-line p-5">Loading distribution finance…</section>;
  if (query.isError) return <section role="alert" className="rounded-2xl border border-line p-5">Distribution finance could not be loaded. Refresh to retry.</section>;
  const channels = query.data.channels;
  const totals = query.data.totals;
  return (
    <section className="space-y-5 rounded-2xl border border-line bg-surface p-5">
      <header>
        <h2 className="font-display text-2xl font-semibold text-fg">Distribution Revenue Schedule</h2>
        <p className="mt-1 text-sm text-muted">Channel estimates, statements and independently verified settlements. Unknown schedules remain unconfigured.</p>
      </header>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Verified settlements" value={money(totals.verifiedSettlementMinor)} note="INR records only; currencies are not combined" />
        <Metric label="Unverified evidence" value={money(totals.unverifiedSettlementMinor)} note="INR evidence only; not received revenue" />
        <Metric label="Statements imported" value={String(totals.statementCount)} note="Statement records" />
        <Metric label="Paid periods · 12 months" value={String(totals.paidPeriodsLast12Months)} note="Verified settlement periods" />
      </div>
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="bg-elevated text-muted"><tr>
            <th className="p-3">Channel</th><th className="p-3">Type</th><th className="p-3">Reporting</th>
            <th className="p-3">Estimate</th><th className="p-3">Payment</th><th className="p-3">Schedule source</th><th className="p-3">Status</th>
          </tr></thead>
          <tbody>
            {channels.length ? channels.map((channel) => (
              <tr key={channel.id} className="border-t border-line">
                <td className="p-3 font-medium">{channel.channel_name}</td>
                <td className="p-3">{channel.channel_type}</td>
                <td className="p-3">{channel.reporting_cadence.replaceAll("_", " ")}</td>
                <td className="p-3">{channel.estimate_delay_days === null ? "Not configured" : `+${channel.estimate_delay_days} days`}</td>
                <td className="p-3">{channel.payment_delay_days === null ? (channel.payment_weekday === null ? "Contract-defined" : `Weekly · ${["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][channel.payment_weekday]}`) : `+${channel.payment_delay_days} days`}</td>
                <td className="p-3">{channel.source_reference || "No source recorded"}</td>
                <td className="p-3"><span className="rounded-full border border-line px-2 py-1 text-xs">{channel.schedule_status.replaceAll("_", " ")}</span></td>
              </tr>
            )) : <tr><td colSpan={7} className="p-6 text-center text-muted">No channel schedules configured. Add verified contractual schedules below.</td></tr>}
          </tbody>
        </table>
      </div>
      {canConfigure ? (
        <details className="rounded-xl border border-line p-4">
          <summary className="cursor-pointer font-medium">Configure distribution channel schedule</summary>
          <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Channel key"><input required pattern="[a-z0-9-]+" value={channelKey} onChange={e=>setChannelKey(e.target.value)} placeholder="amazon-prime-video" /></Field>
            <Field label="Channel name"><input required value={channelName} onChange={e=>setChannelName(e.target.value)} /></Field>
            <Field label="Channel type"><select value={channelType} onChange={e=>setChannelType(e.target.value)}>{["SVOD","AVOD","TVOD","BROADCAST","AGGREGATOR","FIXED_FEE","OTHER"].map(x=><option key={x}>{x}</option>)}</select></Field>
            <Field label="Reporting cadence"><select value={cadence} onChange={e=>setCadence(e.target.value)}>{["MONTHLY","QUARTERLY","FIXED_FEE","CONTRACT_DEFINED"].map(x=><option key={x}>{x}</option>)}</select></Field>
            <Field label="Schedule status"><select value={status} onChange={e=>setStatus(e.target.value)}>{["NOT_CONFIGURED","REFERENCE_ONLY","CONTRACT_CONFIRMED","INACTIVE"].map(x=><option key={x}>{x}</option>)}</select></Field>
            <Field label="Currency (optional)"><input maxLength={3} value={currency} onChange={e=>setCurrency(e.target.value)} placeholder="INR" /></Field>
            <Field label="Estimate delay · days"><input type="number" min="0" max="730" value={estimateDelay} onChange={e=>setEstimateDelay(e.target.value)} placeholder="Leave blank if unknown" /></Field>
            <Field label="Payment delay · days"><input type="number" min="0" max="730" value={paymentDelay} onChange={e=>setPaymentDelay(e.target.value)} placeholder="Leave blank if unknown" /></Field>
            <Field label="Weekly payment day"><select value={weekday} onChange={e=>setWeekday(e.target.value)}><option value="">Not applicable</option>{["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"].map((d,i)=><option key={d} value={i}>{d}</option>)}</select></Field>
            <div className="sm:col-span-2 lg:col-span-3"><Field label="Source / executed contract reference"><input value={sourceReference} onChange={e=>setSourceReference(e.target.value)} placeholder="Required for Contract confirmed" /></Field></div>
            <button disabled={mutation.isPending} className="rounded-lg bg-fg px-4 py-2 text-sm font-medium text-bg disabled:opacity-50">{mutation.isPending ? "Saving…" : "Save schedule"}</button>
          </form>
          <p className="mt-3 text-xs text-muted">Filmhub timing examples are not preloaded as Bridge contracts. Set Contract confirmed only when the executed agreement or verified channel terms support the schedule.</p>
        </details>
      ) : null}
    </section>
  );
}
function Metric({label,value,note}:{label:string;value:string;note:string}) {
  return <div className="rounded-xl border border-line bg-elevated/40 p-4"><p className="text-xs text-muted">{label}</p><p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p><p className="mt-1 text-xs text-muted">{note}</p></div>;
}
function Field({label,children}:{label:string;children:ReactNode}) {
  return <label className="grid gap-1 text-sm"><span className="text-muted">{label}</span>{children}</label>;
}
