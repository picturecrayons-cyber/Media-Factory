import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { assertNotDevUser } from "./guards";

type Period = { from: string; to: string };
const ISO = /^\\d{4}-\\d{2}-\\d{2}$/;
function assertPeriod(input: Period) {
  const validDate = (value: string) => {
    if (!ISO.test(value)) return false;
    const parsed = new Date(value + "T00:00:00.000Z");
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  };
  if (!validDate(input.from) || !validDate(input.to) || input.from > input.to) {
    throw new Error("INVALID_REPORT_PERIOD");
  }
}

export const getBridgeFinanceSummary = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: Period) => input)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    // Finance, Admin and Super Admin may read reports; write/configure
    // permissions remain separate and are not granted by this endpoint.
    assertPermission(actor, "finance.read");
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
      completeness: rows.length === 0 ? "NO_POSTED_LEDGER_ENTRIES" as const : "LEDGER_ENTRIES_ONLY" as const,
      note: rows.length === 0
        ? "No posted Bridge ledger entries exist for this period. This is not evidence of zero business revenue; provider transactions and unposted costs still require reconciliation."
        : "This summary reflects recorded Bridge ledger entries only; provider reconciliation and unposted payables remain separate evidence requirements.",
    };
  });
