import { useQuery } from "@tanstack/react-query";
import { listStudioServiceStatements } from "@/lib/bridge/studio-operations";

type StudioActor = { userId: string; organizationId?: string | null };

function money(paise: number, currency = "INR") {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 2 }).format(paise / 100);
}

function date(value: string | null) {
  return value ? new Date(value).toLocaleDateString("en-IN") : "Not paid";
}

export function StudioStatementsDesk({ actor }: { actor: StudioActor }) {
  const query = useQuery({
    queryKey: ["studio-service-statements", actor.userId, actor.organizationId],
    queryFn: () => listStudioServiceStatements(),
    staleTime: 30_000,
    retry: 1,
  });
  if (query.isPending) return <p className="text-sm text-muted">Loading verified Studio invoices…</p>;
  if (query.isError) return <p role="alert" className="text-sm text-danger">Studio invoices are unavailable. No estimated amounts are displayed.</p>;
  const statements = query.data.statements;
  return (
    <section className="space-y-3 rounded-sm border border-line p-4">
      <div>
        <h3 className="font-display text-xl font-semibold">Service invoices</h3>
        <p className="mt-1 text-sm text-muted">Issued invoices linked to this Studio organization’s service orders. Licensing earnings are displayed separately below.</p>
      </div>
      {!statements.length ? <p className="rounded-sm border border-line p-3 text-sm text-muted">No service invoices have been issued to this Studio organization.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead><tr className="border-b border-line text-xs text-muted"><th className="px-2 py-2">Invoice</th><th className="px-2 py-2">Title / Service</th><th className="px-2 py-2">Issued</th><th className="px-2 py-2">Status</th><th className="px-2 py-2">Total</th><th className="px-2 py-2">Paid</th><th className="px-2 py-2">Refunded</th></tr></thead>
            <tbody>{statements.map((item) => (
              <tr key={item.id} className="border-b border-line/70">
                <td className="px-2 py-3 font-medium">{item.invoiceNumber}</td>
                <td className="px-2 py-3"><span className="block">{item.titleName}</span><span className="text-xs text-muted">{item.category}</span></td>
                <td className="px-2 py-3">{date(item.issuedAt)}</td>
                <td className="px-2 py-3">{item.status}</td>
                <td className="px-2 py-3 tabular-nums">{money(item.totalPaise, item.currency)}</td>
                <td className="px-2 py-3">{date(item.paidAt)}</td>
                <td className="px-2 py-3 tabular-nums">{money(item.refundedPaise, item.currency)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}
