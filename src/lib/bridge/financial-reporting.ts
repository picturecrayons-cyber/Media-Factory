import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { assertNotDevUser } from "./guards";

type Period = { from: string; to: string };
const ISO = /^\d{4}-\d{2}-\d{2}$/;
function assertPeriod(input: Period) {
  if (!ISO.test(input.from) || !ISO.test(input.to) || input.from >= input.to) {
    throw new Error("INVALID_REPORT_PERIOD");
  }
}

export const getBridgeFinanceSummary = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: Period) => input)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "finance.configure");
    assertPeriod(data);

    const sql = await getSql();
    const rows = await sql.query<{
      entry_type: string;
      classification: string;
      amount_paise: string | number;
      entry_count: string | number;
    }>(
      "select entry_type,classification,sum(amount_paise)::bigint as amount_paise,count(*)::bigint as entry_count from public.bridge_financial_ledger where created_at >= $1::date and created_at < ($2::date + interval '1 day') group by entry_type,classification order by entry_type,classification",
      [data.from, data.to],
    );
    const totals = new Map<string, number>();
    const counts = new Map<string, number>();
    for (const row of rows) {
      const key = row.entry_type + ":" + row.classification;
      totals.set(key, Number(row.amount_paise));
      counts.set(key, Number(row.entry_count));
    }
    const sum = (type: string) => rows.filter(x => x.entry_type === type).reduce((n,x)=>n+Number(x.amount_paise),0);
    return {
      platform: "BRIDGE" as const,
      period: data,
      collectedRevenuePaise: sum("REVENUE"),
      refundsPaise: sum("REFUND"),
      chargebacksPaise: sum("CHARGEBACK"),
      paymentFeesPaise: sum("PAYMENT_FEE"),
      taxPaise: sum("TAX"),
      operatingCostsPaise: sum("INTERNAL_COST"),
      passThroughCostsPaise: sum("PASS_THROUGH"),
      settlementsPaise: sum("SETTLEMENT"),
      rows: rows.map(x => ({
        entryType: x.entry_type, classification: x.classification,
        amountPaise: Number(x.amount_paise), entryCount: Number(x.entry_count),
      })),
      source: "bridge_financial_ledger",
      note: "This summary reflects ledger entries only; provider reconciliation and unposted payables remain separate evidence requirements.",
    };
  });
