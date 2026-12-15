import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { assertNotDevUser } from "./guards";

type CreatorStatementRow = {
  id: string;
  title_id: string;
  title_name: string;
  amount_paise: number;
  currency: string;
  status: "PENDING" | "ON_HOLD" | "APPROVED" | "PAID" | "CANCELLED";
  paid_at: string | Date | null;
  created_at: string | Date;
  ledger_recorded: boolean;
};

function iso(value: string | Date | null): string | null {
  if (value == null) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

/**
 * Returns only settlement allocations explicitly assigned to the signed-in
 * Creator and whose title is also owned by that Creator. Ledger details are
 * reduced to a reconciliation flag; internal cost/revenue rows are never exposed.
 */
export const listMyCreatorStatements = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.accountType !== "independent_creator" || actor.internalRole) {
      throw new Error("Creator statement access is restricted to Creator accounts.");
    }
    assertPermission(actor, "title.read_own");

    const sql = await getSql();
    const rows = await sql<CreatorStatementRow>`
      select
        sl.id,
        so.title_id,
        t.name as title_name,
        sl.amount_paise,
        so.currency,
        sl.status,
        sl.paid_at,
        sl.created_at,
        exists (
          select 1
          from public.bridge_financial_ledger fl
          where fl.service_order_id = so.id
            and fl.entry_type = 'SETTLEMENT'
            and fl.metadata ->> 'beneficiaryUserId' = sl.beneficiary_user_id
            and fl.metadata ->> 'beneficiaryType' = sl.beneficiary_type
            and fl.amount_paise = sl.amount_paise
        ) as ledger_recorded
      from public.bridge_service_settlement_lines sl
      join public.bridge_service_orders so on so.id = sl.order_id
      join public.bridge_titles t on t.id = so.title_id
      where sl.beneficiary_user_id = ${actor.userId}
        and t.owner_user_id = ${actor.userId}
        and t.owner_account_type = 'independent_creator'
      order by coalesce(sl.paid_at, sl.created_at) desc
      limit 100
    `;

    return {
      statements: rows.map((row) => ({
        id: row.id,
        titleId: row.title_id,
        titleName: row.title_name,
        amountPaise: Number(row.amount_paise),
        currency: row.currency,
        status: row.status,
        paidAt: iso(row.paid_at),
        createdAt: iso(row.created_at) ?? "",
        ledgerRecorded: row.ledger_recorded === true,
      })),
    };
  });
