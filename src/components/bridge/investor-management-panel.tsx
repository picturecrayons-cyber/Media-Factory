import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { createInvestorInvestment, listAdminInvestorInvestments, listVerifiedInvestorAccounts } from "@/lib/bridge/investor";
import { listTitles } from "@/lib/bridge/titles";

export function InvestorManagementPanel() {
  const qc = useQueryClient();
  const [titleId, setTitleId] = useState("");
  const [investorUserId, setInvestorUserId] = useState("");
  const [investorName, setInvestorName] = useState("");
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState("INR");
  const [participation, setParticipation] = useState("");
  const [notes, setNotes] = useState("");
  const titlesQ = useQuery({ queryKey: ["bridge-titles"], queryFn: () => listTitles() });
  const accountsQ = useQuery({ queryKey: ["bridge-verified-investor-accounts"], queryFn: () => listVerifiedInvestorAccounts() });
  const investmentsQ = useQuery({ queryKey: ["bridge-admin-investments"], queryFn: () => listAdminInvestorInvestments() });
  const mutation = useMutation({
    mutationFn: createInvestorInvestment,
    onSuccess: () => {
      toast.success("Investor record saved. No ownership or distribution rights were granted.");
      setInvestorUserId(""); setInvestorName(""); setReference(""); setAmount(""); setParticipation(""); setNotes("");
      void qc.invalidateQueries({ queryKey: ["bridge-admin-investments"] });
      void qc.invalidateQueries({ queryKey: ["bridge-audit"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Investor record could not be saved"),
  });
  const titles = titlesQ.data?.titles ?? [];
  const accounts = accountsQ.data?.investors ?? [];
  const rows = investmentsQ.data?.investments ?? [];
  const submit = () => {
    const selected = accounts.find((item) => item.user_id === investorUserId);
    mutation.mutate({ data: {
      titleId, investorName: investorName.trim() || selected?.display_name || "",
      investorUserId: investorUserId || null, investmentReference: reference.trim() || null,
      investedAmountPaise: Math.round(Number(amount) * 100), currency: currency as "INR" | "USD" | "AED" | "GBP" | "EUR",
      participationPercent: Number(participation), notes: notes.trim() || null,
    }});
  };
  return (
    <section className="space-y-4 rounded-2xl border border-line bg-surface p-5">
      <div><p className="text-xs font-semibold uppercase tracking-widest text-accent">Finance · Super Admin</p><h2 className="font-display text-2xl font-semibold">Investor Management</h2><p className="text-xs text-muted">Record capital and participation against a title. Investor records do not change ownership, grant Buyer rights, or authorize distribution.</p></div>
      {titlesQ.isError || accountsQ.isError || investmentsQ.isError ? <p role="alert" className="text-sm text-muted">Investor data could not be loaded. Refresh to retry.</p> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-xs"><span className="text-muted">Title</span><select value={titleId} onChange={(e) => setTitleId(e.target.value)} className="w-full rounded-lg border border-line bg-elevated px-3 py-2"><option value="">Select title</option>{titles.map((title) => <option key={title.id} value={title.id}>{title.name}</option>)}</select></label>
        <label className="space-y-1 text-xs"><span className="text-muted">Verified Investor account (optional)</span><select value={investorUserId} onChange={(e) => { const id=e.target.value; setInvestorUserId(id); const match=accounts.find((item) => item.user_id===id); if(match) setInvestorName(match.display_name); }} className="w-full rounded-lg border border-line bg-elevated px-3 py-2"><option value="">Unlinked / external investor</option>{accounts.map((account) => <option key={account.user_id} value={account.user_id}>{account.display_name} · {account.email}</option>)}</select></label>
        <label className="space-y-1 text-xs"><span className="text-muted">Investor name</span><input value={investorName} onChange={(e) => setInvestorName(e.target.value)} maxLength={160} className="w-full rounded-lg border border-line bg-elevated px-3 py-2" /></label>
        <label className="space-y-1 text-xs"><span className="text-muted">Investment reference</span><input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={160} className="w-full rounded-lg border border-line bg-elevated px-3 py-2" /></label>
        <label className="space-y-1 text-xs"><span className="text-muted">Capital amount</span><input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className="w-full rounded-lg border border-line bg-elevated px-3 py-2" /></label>
        <label className="space-y-1 text-xs"><span className="text-muted">Currency</span><select value={currency} onChange={(e) => setCurrency(e.target.value)} className="w-full rounded-lg border border-line bg-elevated px-3 py-2"><option>INR</option><option>USD</option><option>AED</option><option>GBP</option><option>EUR</option></select></label>
        <label className="space-y-1 text-xs"><span className="text-muted">Participation (%)</span><input type="number" min="0" max="100" step="0.0001" value={participation} onChange={(e) => setParticipation(e.target.value)} className="w-full rounded-lg border border-line bg-elevated px-3 py-2" /></label>
        <label className="space-y-1 text-xs sm:col-span-2"><span className="text-muted">Notes / agreement reference (do not upload sensitive documents here)</span><textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} rows={2} className="w-full rounded-lg border border-line bg-elevated px-3 py-2" /></label>
      </div>
      <Button disabled={mutation.isPending || !titleId || !(investorName.trim() || investorUserId) || amount==="" || !Number.isFinite(Number(amount)) || Number(amount)<0 || participation==="" || !Number.isFinite(Number(participation)) || Number(participation)<0 || Number(participation)>100} onClick={submit}>{mutation.isPending ? "Saving…" : "Record investment"}</Button>
      <div className="space-y-2"><h3 className="font-semibold">Recorded investor register</h3>{investmentsQ.isPending ? <p className="text-xs text-muted">Loading records…</p> : null}<div className="overflow-x-auto"><table className="w-full min-w-[680px] text-left text-xs"><thead className="border-b border-line text-muted"><tr><th className="p-2">Title</th><th className="p-2">Investor</th><th className="p-2">Reference</th><th className="p-2">Capital</th><th className="p-2">Participation</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id} className="border-b border-line/60"><td className="p-2">{row.titleName}</td><td className="p-2">{row.investorName}</td><td className="p-2">{row.investmentReference ?? "—"}</td><td className="p-2">{row.currency} {Number(row.investedAmountPaise ?? 0)/100}</td><td className="p-2">{Number(row.participationPercent ?? 0).toFixed(4)}%</td></tr>)}{!rows.length ? <tr><td colSpan={5} className="p-5 text-center text-muted">No investor records are recorded.</td></tr> : null}</tbody></table></div></div>
    </section>
  );
}
