import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { createInvestorOpportunity, listAdminInvestorApplications, updateInvestorApplicationStatus } from "@/lib/bridge/investor";

export function InvestorOpportunityAdminDesk() {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [minimum, setMinimum] = useState("");
  const [target, setTarget] = useState("");
  const applicationsQ = useQuery({ queryKey: ["bridge-investor-applications-admin"], queryFn: () => listAdminInvestorApplications() });
  const refresh = async () => queryClient.invalidateQueries({ queryKey: ["bridge-investor-applications-admin"] });
  const createQ = useMutation({
    mutationFn: () => createInvestorOpportunity({ data: {
      title, summary,
      minimumInvestmentPaise: minimum.trim() ? Math.round(Number(minimum) * 100) : null,
      targetAmountPaise: target.trim() ? Math.round(Number(target) * 100) : null,
    } }),
    onSuccess: async () => { setTitle(""); setSummary(""); setMinimum(""); setTarget(""); await refresh(); },
  });
  const statusQ = useMutation({
    mutationFn: (args: { applicationId: string; status: "UNDER_REVIEW" | "APPROVED" | "DECLINED" | "WITHDRAWN" }) => updateInvestorApplicationStatus({ data: args }),
    onSuccess: refresh,
  });
  return (
    <section className="space-y-4 rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <div><h3 className="font-display text-xl font-semibold">Investor opportunities & applications</h3><p className="mt-1 text-sm text-muted">Super Admin publishes opportunity information and reviews applications. Investor applications are administrative interest records only; approval does not create an investment agreement, equity, rights, title access or Loop authorization.</p></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm sm:col-span-2"><span className="font-medium">Opportunity title</span><input className="h-10 w-full rounded-lg border border-line bg-bg px-3" value={title} onChange={(event) => setTitle(event.target.value)} /></label>
        <label className="space-y-1 text-sm sm:col-span-2"><span className="font-medium">Description / authorized information</span><textarea className="min-h-24 w-full rounded-lg border border-line bg-bg p-3" value={summary} onChange={(event) => setSummary(event.target.value)} /></label>
        <label className="space-y-1 text-sm"><span className="font-medium">Minimum investment (₹, optional)</span><input type="number" min="0" step="0.01" className="h-10 w-full rounded-lg border border-line bg-bg px-3" value={minimum} onChange={(event) => setMinimum(event.target.value)} /></label>
        <label className="space-y-1 text-sm"><span className="font-medium">Target amount (₹, optional)</span><input type="number" min="0" step="0.01" className="h-10 w-full rounded-lg border border-line bg-bg px-3" value={target} onChange={(event) => setTarget(event.target.value)} /></label>
      </div>
      <button className="rounded-full border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50" disabled={title.trim().length < 3 || summary.trim().length < 10 || createQ.isPending} onClick={() => createQ.mutate()}>Open investor opportunity</button>
      {createQ.error ? <p role="alert" className="text-sm text-red-600">{createQ.error.message}</p> : null}
      <div className="border-t border-line pt-4"><h4 className="font-semibold">Submitted applications</h4>
        {applicationsQ.isError ? <p role="alert" className="mt-2 text-sm text-red-600">Investor applications could not be loaded.</p> : null}
        <div className="mt-3 space-y-3">
          {(applicationsQ.data?.applications ?? []).map((application) => <article key={application.id} className="rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><strong>{application.opportunityTitle}</strong><span className="text-xs text-muted">{application.status.replaceAll("_", " ")}</span></div>
            <p className="mt-1 text-xs text-muted">{application.investorName} · {application.investorEmail}</p>
            <p className="mt-2 whitespace-pre-wrap text-sm">{application.interestNote}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {(["UNDER_REVIEW", "APPROVED", "DECLINED"] as const).map((status) => <button key={status} disabled={statusQ.isPending || application.status === status} onClick={() => statusQ.mutate({ applicationId: application.id, status })} className="rounded-full border border-line px-3 py-1.5 text-xs font-semibold disabled:opacity-40">{status.replaceAll("_", " ")}</button>)}
            </div>
          </article>)}
          {!applicationsQ.isPending && !applicationsQ.isError && !(applicationsQ.data?.applications.length) ? <p className="text-sm text-muted">No investor applications have been submitted.</p> : null}
        </div>
        {statusQ.error ? <p role="alert" className="mt-2 text-sm text-red-600">{statusQ.error.message}</p> : null}
      </div>
    </section>
  );
}
