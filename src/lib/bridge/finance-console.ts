import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertPermission } from "./rbac";
import { requireVerifiedActor } from "./session";
import { getCommercialFinancialSummary } from "./service-revenue";

export type FinancePaymentRow = {
  id: string; purpose: string; provider: string; provider_order_id: string | null;
  provider_payment_id: string | null; amount_paise: number; currency: string; status: string;
  provider_fee_paise: number | null; provider_tax_paise: number | null;
  refunded_amount_paise: number; chargeback_amount_paise: number;
  provider_failure_reason: string | null; verified_at: string | null; created_at: string;
};
export type FinanceInvoiceRow = {
  id: string; invoice_number: string; status: string; subtotal_paise: number;
  tax_paise: number; total_paise: number; refunded_amount_paise: number;
  currency: string; issued_at: string; paid_at: string | null;
};
export type FinanceWebhookRow = {
  event_id: string; event_name: string; status: string; created_at: string; processed_at: string | null;
};
export type FinanceSettlementRow = {
  id: string; beneficiary_type: string; amount_paise: number; status: string;
  basis: string; created_at: string; title_name: string | null;
};
export type FinanceConsoleData = {
  generatedAt: string;
  summary: Awaited<ReturnType<typeof getCommercialFinancialSummary>>;
  payments: FinancePaymentRow[] | null;
  invoices: FinanceInvoiceRow[] | null;
  webhooks: FinanceWebhookRow[] | null;
  settlementLines: FinanceSettlementRow[] | null;
  unavailable: string[];
};

export const getFinanceConsoleData = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<FinanceConsoleData> => {
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "finance.read");
    const sql = await getSql();
    const unavailable: string[] = [];
    const safeRead = async <T,>(name: string, run: () => Promise<T>): Promise<T | null> => {
      try { return await run(); }
      catch { unavailable.push(name); return null; }
    };
    const [summary, payments, invoices, webhooks, settlementLines] = await Promise.all([
      getCommercialFinancialSummary(),
      safeRead("Payments", async () => sql.query<FinancePaymentRow>(
        "select id,purpose,provider,provider_order_id,provider_payment_id,amount_paise,currency,status,provider_fee_paise,provider_tax_paise,refunded_amount_paise,chargeback_amount_paise,provider_failure_reason,verified_at,created_at from public.bridge_payments order by created_at desc limit 200", []
      )),
      safeRead("Invoices", async () => sql.query<FinanceInvoiceRow>(
        "select id,invoice_number,status,subtotal_paise,tax_paise,total_paise,refunded_amount_paise,currency,issued_at,paid_at from public.bridge_service_invoices order by issued_at desc limit 200", []
      )),
      safeRead("Webhook events", async () => sql.query<FinanceWebhookRow>(
        "select event_id,event_name,status,created_at,processed_at from public.bridge_webhook_events order by created_at desc limit 100", []
      )),
      safeRead("Settlement allocations", async () => sql.query<FinanceSettlementRow>(
        "select l.id,l.beneficiary_type,l.amount_paise,l.status,l.basis,l.created_at,t.name as title_name from public.bridge_service_settlement_lines l left join public.bridge_service_orders o on o.id=l.order_id left join public.bridge_titles t on t.id=o.title_id order by l.created_at desc limit 200", []
      )),
    ]);
    return { generatedAt: new Date().toISOString(), summary, payments, invoices, webhooks, settlementLines, unavailable };
  });
