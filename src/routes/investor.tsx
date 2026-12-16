import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listInvestorInvestments, listInvestorOpportunities, listInvestorApplications, submitInvestorApplication, withdrawInvestorApplication } from "@/lib/bridge/investor";

export const Route = createFileRoute("/investor")({ component: Investor });

function Investor() {
  return (
    <RequireBridge allow="investor">
      {(actor) => (
        <BridgeShell actor={actor} title="Investor desk">
          <InvestorBody userId={actor.userId} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function InvestorBody({ userId }: { userId: string }) {
  const queryClient = useQueryClient();
  const [interestNote, setInterestNote] = useState("");
  const opportunitiesQ = useQuery({ queryKey: ["bridge-investor-opportunities", userId], queryFn: () => listInvestorOpportunities() });
  const applicationsQ = useQuery({ queryKey: ["bridge-investor-applications", userId], queryFn: () => listInvestorApplications() });
  const applyMutation = useMutation({
    mutationFn: (opportunityId: string) => submitInvestorApplication({ data: { opportunityId, interestNote } }),
    onSuccess: async () => {
      setInterestNote("");
      await queryClient.invalidateQueries({ queryKey: ["bridge-investor-applications", userId] });
    },
  });
  const withdrawMutation = useMutation({
    mutationFn: (applicationId: string) => withdrawInvestorApplication({ data: { applicationId } }),
    onSuccess: async () => queryClient.invalidateQueries({ queryKey: ["bridge-investor-applications", userId] }),
  });
  const investmentsQ = useQuery({
    queryKey: ["bridge-investor-investments", userId],
    queryFn: () => listInvestorInvestments(),
  });
  const rows = investmentsQ.data?.investments ?? [];
  const totalCapital = rows.reduce((sum, row) => sum + Number(row.investedAmountPaise ?? 0), 0);

  return (
    <div className="space-y-6">
      {investmentsQ.isPending ? <p className="text-sm text-muted">Loading your assigned investment records…</p> : null}
      {investmentsQ.isError ? (
        <p role="alert" className="rounded-sm border border-line p-4 text-sm text-muted">
          Your portfolio could not be loaded. Totals are hidden until the authenticated data source responds.
        </p>
      ) : null}
      {!investmentsQ.isPending && !investmentsQ.isError ? <>
      <section className="grid gap-3 sm:grid-cols-3">
        <article className="rounded-sm border border-line p-4"><p className="text-xs uppercase tracking-widest text-muted">Scope</p><p className="mt-2 text-sm">Assigned titles only. Read participation. No title edits.</p></article>
        <article className="rounded-sm border border-line p-4"><p className="text-xs uppercase tracking-widest text-muted">Opportunity</p><p className="mt-2 text-sm">Capital is recorded by Bridge. You see only titles assigned to this account.</p></article>
        <article className="rounded-sm border border-line p-4"><p className="text-xs uppercase tracking-widest text-muted">Recorded capital</p><p className="mt-2 text-2xl font-semibold">₹{Math.round(totalCapital / 100).toLocaleString("en-IN")}</p></article>
      </section>

      <section className="rounded-3xl border border-line bg-surface p-6">
        <div><p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Opportunities</p><h3 className="mt-1 font-display text-2xl font-semibold">Investment opportunities</h3></div>
        <p className="mt-2 text-sm text-muted">Submitting interest is an application only. It does not grant ownership, rights, title access or publication authority.</p>
        <label className="mt-4 block space-y-1 text-sm"><span className="font-medium">Your note of interest</span><textarea className="min-h-20 w-full rounded-lg border border-line bg-bg p-3" value={interestNote} onChange={(event) => setInterestNote(event.target.value)} placeholder="Briefly describe your interest (minimum 10 characters)." /></label>
        {opportunitiesQ.isError ? <p role="alert" className="mt-3 text-sm text-red-600">Opportunities could not be loaded.</p> : null}
        <div className="mt-4 space-y-3">
          {(opportunitiesQ.data?.opportunities ?? []).map((opportunity) => <article key={opportunity.id} className="rounded-xl border border-line p-4">
            <h4 className="font-semibold">{opportunity.title}</h4><p className="mt-2 whitespace-pre-wrap text-sm text-muted">{opportunity.summary}</p>
            <p className="mt-2 text-xs text-muted">Minimum: {opportunity.minimumInvestmentPaise == null ? "Not specified" : "₹" + Math.round(Number(opportunity.minimumInvestmentPaise) / 100).toLocaleString("en-IN")}</p>
            <button className="mt-3 rounded-full border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50" disabled={interestNote.trim().length < 10 || applyMutation.isPending} onClick={() => applyMutation.mutate(opportunity.id)}>Submit interest</button>
          </article>)}
          {!opportunitiesQ.isPending && !opportunitiesQ.isError && !(opportunitiesQ.data?.opportunities.length) ? <p className="text-sm text-muted">No open opportunities are available.</p> : null}
        </div>
        {applyMutation.error ? <p role="alert" className="mt-3 text-sm text-red-600">{applyMutation.error.message}</p> : null}
      </section>
      <section className="rounded-3xl border border-line bg-surface p-6">
        <h3 className="font-display text-xl font-semibold">Your applications</h3>
        <div className="mt-3 space-y-2">
          {(applicationsQ.data?.applications ?? []).map((application) => <article key={application.id} className="rounded-lg border border-line p-3">
            <div className="flex flex-wrap justify-between gap-2"><strong>{application.opportunityTitle}</strong><span className="text-xs text-muted">{application.status.replaceAll("_", " ")}</span></div>
            <p className="mt-2 whitespace-pre-wrap text-sm text-muted">{application.interestNote}</p>
            {["SUBMITTED", "UNDER_REVIEW"].includes(application.status) ? <button className="mt-2 rounded-full border border-line px-3 py-1.5 text-xs font-semibold disabled:opacity-50" disabled={withdrawMutation.isPending} onClick={() => withdrawMutation.mutate(application.id)}>Withdraw application</button> : null}
          </article>)}
          {!applicationsQ.isPending && !(applicationsQ.data?.applications.length) ? <p className="text-sm text-muted">No applications submitted yet.</p> : null}
        </div>
        {withdrawMutation.error ? <p role="alert" className="mt-2 text-sm text-red-600">{withdrawMutation.error.message}</p> : null}
      </section>
      <section className="rounded-3xl border border-line bg-surface p-6">
        <div className="flex items-end justify-between gap-3">
          <div><p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Portfolio</p><h3 className="mt-1 font-display text-2xl font-semibold">Your investments</h3></div>
        </div>
        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[700px] text-left text-sm">
            <thead className="border-b border-line text-xs uppercase tracking-wider text-muted"><tr><th className="px-3 py-3">Title</th><th className="px-3 py-3">Reference</th><th className="px-3 py-3">Capital</th><th className="px-3 py-3">Participation</th><th className="px-3 py-3">Recorded</th></tr></thead>
            <tbody className="divide-y divide-line">
              {rows.map((row) => <tr key={row.id}><td className="px-3 py-3">{row.titleName}</td><td className="px-3 py-3">{row.investmentReference ?? "—"}</td><td className="px-3 py-3">₹{Math.round(Number(row.investedAmountPaise ?? 0) / 100).toLocaleString("en-IN")}</td><td className="px-3 py-3">{Number(row.participationPercent ?? 0).toFixed(2)}%</td><td className="px-3 py-3">{new Date(row.createdAt).toLocaleDateString("en-IN")}</td></tr>)}
              {!rows.length ? <tr><td colSpan={5} className="px-3 py-8 text-center text-muted">No investment records are assigned to this account yet.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </section>
      </> : null}
    </div>
  );
}

