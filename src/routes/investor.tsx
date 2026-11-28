import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listInvestorInvestments } from "@/lib/bridge/investor";

export const Route = createFileRoute("/investor")({ component: Investor });

function money(paise: number | string | null) {
  if (paise == null || paise === "") return "Not recorded";
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(Number(paise) / 100);
}

function Investor() {
  return (
    <RequireBridge allow="investor">
      {(actor) => (
        <BridgeShell actor={actor} title="Investor portfolio">
          <InvestorBody userId={actor.userId} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function InvestorBody({ userId }: { userId: string }) {
  const investmentsQ = useQuery({
    queryKey: ["bridge-investor-investments", userId],
    queryFn: () => listInvestorInvestments(),
  });
  const rows = investmentsQ.data?.investments ?? [];
  const knownCapital = rows.reduce((sum, row) => sum + (row.investedAmountPaise == null ? 0 : Number(row.investedAmountPaise)), 0);
  const missingCapital = rows.filter((row) => row.investedAmountPaise == null).length;
  const knownParticipation = rows.filter((row) => row.participationPercent != null).length;

  function downloadPortfolio() {
    const quote = (value: string) => '"' + value.replace(/"/g, '""') + '"';
    const lines = [
      ["Title", "Investment reference", "Recorded capital (INR)", "Participation (%)", "Record date"],
      ...rows.map((row) => [
        row.titleName,
        row.investmentReference ?? "",
        row.investedAmountPaise == null ? "" : (Number(row.investedAmountPaise) / 100).toFixed(2),
        row.participationPercent == null ? "" : String(row.participationPercent),
        new Date(row.createdAt).toISOString(),
      ]),
    ];
    const csv = lines.map((line) => line.map((value) => quote(String(value))).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "crayons-bridge-investor-portfolio.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-line bg-surface p-5 sm:p-7">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Investor desk</p>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl font-semibold">Portfolio overview</h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">Read-only access to investment positions explicitly assigned to your verified Bridge account. No projections or unverified returns are displayed.</p>
          </div>
          {!investmentsQ.isPending && !investmentsQ.isError && rows.length ? (
            <button type="button" onClick={downloadPortfolio} className="rounded-full border border-line px-4 py-2 text-sm font-semibold hover:bg-elevated">Export portfolio CSV</button>
          ) : null}
        </div>
      </section>

      {investmentsQ.isPending ? <p className="text-sm text-muted">Loading your assigned investment records…</p> : null}
      {investmentsQ.isError ? (
        <p role="alert" className="rounded-xl border border-line p-4 text-sm text-muted">
          Your portfolio could not be loaded. Portfolio totals are hidden until the authenticated data source responds.
        </p>
      ) : null}

      {!investmentsQ.isPending && !investmentsQ.isError ? (
        <>
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Metric label="Assigned investments" value={String(rows.length)} detail="Verified account scope" />
            <Metric label="Recorded capital" value={money(knownCapital)} detail={missingCapital ? `${missingCapital} record(s) have no capital amount` : "Sum of recorded positions"} />
            <Metric label="Participation records" value={String(knownParticipation)} detail="Only recorded percentages" />
            <Metric label="Unrecorded capital" value={String(missingCapital)} detail="Positions requiring data completion" />
          </section>

          <section className="rounded-2xl border border-line bg-surface p-5 sm:p-7">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Portfolio register</p>
                <h3 className="mt-1 font-display text-xl font-semibold">Assigned title participation</h3>
              </div>
              <span className="text-xs text-muted">Latest 200 assigned records</span>
            </div>
            <div className="mt-5 overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead className="border-b border-line text-xs uppercase tracking-wider text-muted">
                  <tr><th className="px-3 py-3">Title</th><th className="px-3 py-3">Reference</th><th className="px-3 py-3">Capital</th><th className="px-3 py-3">Participation</th><th className="px-3 py-3">Recorded</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td className="px-3 py-3 font-medium">{row.titleName}</td>
                      <td className="px-3 py-3">{row.investmentReference ?? "—"}</td>
                      <td className="px-3 py-3 tabular-nums">{money(row.investedAmountPaise)}</td>
                      <td className="px-3 py-3 tabular-nums">{row.participationPercent == null ? "Not recorded" : `${Number(row.participationPercent).toFixed(2)}%`}</td>
                      <td className="px-3 py-3">{new Date(row.createdAt).toLocaleDateString("en-IN")}</td>
                    </tr>
                  ))}
                  {!rows.length ? <tr><td colSpan={5} className="px-3 py-10 text-center text-muted">No investment records are assigned to this account yet.</td></tr> : null}
                </tbody>
              </table>
            </div>
          </section>

          <section className="grid gap-4 lg:grid-cols-2">
            <article className="rounded-2xl border border-line bg-surface p-5">
              <h3 className="font-semibold">Statements & distributions</h3>
              <p className="mt-2 text-sm leading-6 text-muted">Investor-specific distribution statements and payout reconciliation are not connected to this portfolio feed. No return, dividend, or payout amount is inferred from title-level settlement totals.</p>
              <p className="mt-3 text-xs font-semibold uppercase tracking-wider text-muted">Not available · verified investor ledger required</p>
            </article>
            <article className="rounded-2xl border border-line bg-surface p-5">
              <h3 className="font-semibold">Access & reporting</h3>
              <p className="mt-2 text-sm leading-6 text-muted">This view is read-only and limited to records assigned to the signed-in investor identity. Investment changes, ownership documents and financial approvals remain controlled by authorized Bridge staff.</p>
              <p className="mt-3 text-xs font-semibold uppercase tracking-wider text-muted">Account-scoped · read only</p>
            </article>
          </section>
        </>
      ) : null}
    </div>
  );
}

function Metric({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <article className="rounded-2xl border border-line bg-surface p-4">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted">{label}</p>
      <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-muted">{detail}</p>
    </article>
  );
}
