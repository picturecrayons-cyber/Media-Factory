import { useQuery } from "@tanstack/react-query";
import { getStudioStatements } from "@/lib/bridge/studio-business-operations";

function moneyMinor(amount: number, currency: string) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: currency || "INR",
    maximumFractionDigits: 2,
  }).format(amount / 100);
}

export function StudioStatements() {
  const query = useQuery({
    queryKey: ["bridge-studio-statements"],
    queryFn: () => getStudioStatements(),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: 1,
  });

  if (query.isPending) {
    return <p className="text-sm text-muted">Loading Studio statements…</p>;
  }
  if (query.isError || !query.data) {
    return (
      <div role="alert" className="rounded-xl border border-line p-4">
        <p className="text-sm text-muted">Studio statements could not be loaded for this organization.</p>
        <button type="button" onClick={() => void query.refetch()} className="mt-3 rounded-lg border border-line px-3 py-2 text-sm font-semibold">Retry</button>
      </div>
    );
  }

  const { statementLines, verifiedSettlements } = query.data;
  if (!statementLines.length && !verifiedSettlements.length) {
    return (
      <div className="rounded-xl border border-dashed border-line p-5">
        <h3 className="font-semibold">No statement records yet</h3>
        <p className="mt-1 text-sm text-muted">There are no channel statement lines or verified settlements linked to this Studio organization. No estimated income is shown as received revenue.</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">{statementLines.length} statement line{statementLines.length === 1 ? "" : "s"} · {verifiedSettlements.length} verified settlement{verifiedSettlements.length === 1 ? "" : "s"}</p>
        <button type="button" onClick={() => void query.refetch()} className="rounded-lg border border-line px-3 py-2 text-xs font-semibold">Refresh</button>
      </div>
      {statementLines.length ? (
        <section>
          <h3 className="mb-2 font-semibold">Channel statements</h3>
          <div className="space-y-2">
            {statementLines.map((line) => (
              <article key={line.id} className="rounded-xl border border-line p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h4 className="font-semibold">{line.title_name}</h4>
                    <p className="mt-1 text-sm text-muted">{line.channel_name} · {line.period_start} – {line.period_end}</p>
                    {line.statement_reference ? <p className="mt-1 text-xs text-muted">Reference: {line.statement_reference}</p> : null}
                  </div>
                  <span className="rounded-full border border-line px-2 py-1 text-xs text-muted">{line.statement_status.replaceAll("_", " ")}</span>
                </div>
                <div className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
                  <p>Reported gross: <strong>{moneyMinor(line.grossMinor, line.currency)}</strong></p>
                  <p>Adjustments: <strong>{moneyMinor(line.adjustmentsMinor, line.currency)}</strong></p>
                  <p>Net reported: <strong>{moneyMinor(line.netMinor, line.currency)}</strong></p>
                </div>
                <p className="mt-2 text-xs text-muted">Reported statement data; not treated as received cash until reconciled with a verified settlement.</p>
              </article>
            ))}
          </div>
        </section>
      ) : null}
      {verifiedSettlements.length ? (
        <section>
          <h3 className="mb-2 font-semibold">Verified settlements</h3>
          <div className="space-y-2">
            {verifiedSettlements.map((settlement) => (
              <article key={settlement.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line p-4">
                <div>
                  <p className="font-semibold">{settlement.settlement_reference}</p>
                  <p className="mt-1 text-xs text-muted">{settlement.settlement_period_start} – {settlement.settlement_period_end} · {settlement.received_at ? new Date(settlement.received_at).toLocaleDateString("en-IN") : "Received date not recorded"}</p>
                </div>
                <p className="text-lg font-semibold tabular-nums">{moneyMinor(settlement.amountMinor, settlement.currency)}</p>
              </article>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
