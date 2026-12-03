import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";
type NumericValue = number | string;
type TimestampValue = Date | string;
type VendorServiceRow = { service_code: string; vendor_name: string; category: string; status: string; billing_mode: string; account_reference: string | null; billing_currency: string; notes: string; updated_at: TimestampValue };
type VendorBudgetRow = { id: string; service_code: string | null; period_month: string; currency: string; budget_limit_minor: NumericValue; reason: string; configured_by: string; created_at: TimestampValue };
type VendorExpenseRow = { id: string; service_code: string; expense_type: string; period_start: TimestampValue; period_end: TimestampValue; currency: string; subtotal_minor: NumericValue; tax_minor: NumericValue; total_minor: NumericValue; status: string; vendor_invoice_reference: string | null; evidence_reference: string | null; description: string; requested_by: string; decided_by: string | null; decision_reason: string | null; requested_at: TimestampValue; decided_at: TimestampValue | null; paid_at: TimestampValue | null };
type VendorTotalsRow = { currency: string; status: string; total_minor: NumericValue; expense_count: number };
type BudgetMutationRow = { id: string; budget_limit_minor: NumericValue };
type ExpenseMutationRow = { id: string; status: string; total_minor: NumericValue };
type ExpenseDecisionRow = { id: string; service_code: string; period_start: TimestampValue; currency: string; total_minor: NumericValue; status: string };
type BudgetCapRow = { id: string; service_code: string | null; budget_limit_minor: NumericValue };
type AmountRow = { committed_minor: NumericValue };
type PendingAmountRow = { pending_minor: NumericValue };
type PaidExpenseRow = { id: string; status: string; total_minor: NumericValue; currency: string };


function requireSuperAdmin(actor: { internalRole: string | null; emailVerified: boolean }) {
  if (!actor.emailVerified || actor.internalRole !== "super_admin") {
    throw new Error("Verified Bridge Super Admin access required");
  }
}

const serviceSchema = z.object({
  serviceCode: z.string().regex(/^[A-Z][A-Z0-9_]{1,39}$/),
  vendorName: z.string().min(2).max(120),
  category: z.enum(["CLOUD_STORAGE","APP_HOSTING","DATABASE","SOURCE_CONTROL","EMAIL","PAYMENTS","API","OTHER"]),
  billingMode: z.enum(["MANUAL","INVOICE_IMPORT"]).default("MANUAL"),
  accountReference: z.string().max(160).nullable().optional(),
  currency: z.string().regex(/^[A-Z]{3}$/).default("INR"),
  notes: z.string().max(1000).default(""),
});

const budgetSchema = z.object({
  serviceCode: z.string().regex(/^[A-Z][A-Z0-9_]{1,39}$/).nullable().optional(),
  periodMonth: z.string().regex(/^\d{4}-\d{2}-01$/),
  currency: z.string().regex(/^[A-Z]{3}$/).default("INR"),
  limitMinor: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  reason: z.string().min(3).max(500),
});

const expenseSchema = z.object({
  serviceCode: z.string().regex(/^[A-Z][A-Z0-9_]{1,39}$/),
  expenseType: z.enum(["SUBSCRIPTION","USAGE","STORAGE","BANDWIDTH","TRANSACTION_FEE","TAX","RENEWAL","UPGRADE","OTHER"]),
  periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  currency: z.string().regex(/^[A-Z]{3}$/).default("INR"),
  subtotalMinor: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  taxMinor: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).default(0),
  invoiceReference: z.string().max(160).nullable().optional(),
  evidenceReference: z.string().max(500).nullable().optional(),
  description: z.string().min(3).max(1000),
  idempotencyKey: z.string().min(12).max(200),
});

const decisionSchema = z.object({
  expenseId: z.string().uuid(),
  decision: z.enum(["APPROVED","REJECTED"]),
  reason: z.string().min(3).max(500),
});

export const getVendorCostControl = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    const [services,budgets,expenses,totals] = await Promise.all([
      sql.query<VendorServiceRow>("select service_code,vendor_name,category,status,billing_mode,account_reference,billing_currency,notes,updated_at from public.bridge_vendor_services order by vendor_name", []),
      sql.query<VendorBudgetRow>("select id,service_code,period_month,currency,budget_limit_minor,reason,configured_by,created_at from public.bridge_vendor_budgets order by period_month desc,service_code", []),
      sql.query<VendorExpenseRow>("select id,service_code,expense_type,period_start,period_end,currency,subtotal_minor,tax_minor,total_minor,status,vendor_invoice_reference,evidence_reference,description,requested_by,decided_by,decision_reason,requested_at,decided_at,paid_at from public.bridge_vendor_expenses order by requested_at desc limit 200", []),
      sql.query<VendorTotalsRow>("select currency,status,sum(total_minor)::bigint as total_minor,count(*)::int as expense_count from public.bridge_vendor_expenses group by currency,status order by currency,status", []),
    ]);
    return { services,budgets,expenses,totals, policy: { defaultMonthlyBudgetMinor: 0, requiresSuperAdminApproval: true, paidVendorApiCollection: false } };
  });

export const upsertVendorService = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(serviceSchema)
  .handler(async ({ context,data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    await sql.query(
      "insert into public.bridge_vendor_services(service_code,vendor_name,category,billing_mode,account_reference,billing_currency,notes,created_by,updated_by) values($1,$2,$3,$4,$5,$6,$7,$8,$8) on conflict(service_code) do update set vendor_name=excluded.vendor_name,category=excluded.category,billing_mode=excluded.billing_mode,account_reference=excluded.account_reference,billing_currency=excluded.billing_currency,notes=excluded.notes,updated_by=excluded.updated_by,updated_at=now()",
      [data.serviceCode,data.vendorName,data.category,data.billingMode,data.accountReference ?? null,data.currency,data.notes,actor.userId],
    );
    await writeAudit({ actorUserId: actor.userId,action:"finance.vendor_service_configured",entityType:"bridge_vendor_service",entityId:data.serviceCode,metadata:{category:data.category,billingMode:data.billingMode} });
    return { serviceCode:data.serviceCode, saved:true };
  });

export const setVendorMonthlyBudget = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(budgetSchema)
  .handler(async ({ context,data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    if (data.serviceCode) {
      const service = await sql.query<{ service_code: string }>("select service_code from public.bridge_vendor_services where service_code=$1 and status='ACTIVE'",[data.serviceCode]);
      if (!service[0]) throw new Error("Active vendor service required");
    }
    const result = await sql.transaction(async (tx) => {
      const existing = await tx.query<BudgetMutationRow>(
        "select id,budget_limit_minor from public.bridge_vendor_budgets where service_code is not distinct from $1 and period_month=$2::date and currency=$3 for update",
        [data.serviceCode ?? null,data.periodMonth,data.currency],
      );
      if (existing[0]) {
        const updated = await tx.query<BudgetMutationRow>(
          "update public.bridge_vendor_budgets set budget_limit_minor=$2,reason=$3,configured_by=$4 where id=$1 returning id,budget_limit_minor",
          [existing[0].id,data.limitMinor,data.reason,actor.userId],
        );
        return { ...updated[0],previousLimitMinor:existing[0].budget_limit_minor,updated:true };
      }
      const inserted = await tx.query<BudgetMutationRow>(
        "insert into public.bridge_vendor_budgets(service_code,period_month,currency,budget_limit_minor,reason,configured_by) values($1,$2::date,$3,$4,$5,$6) returning id,budget_limit_minor",
        [data.serviceCode ?? null,data.periodMonth,data.currency,data.limitMinor,data.reason,actor.userId],
      );
      return { ...inserted[0],previousLimitMinor:null,updated:false };
    });
    await writeAudit({ actorUserId:actor.userId,action:"finance.vendor_budget_configured",entityType:"bridge_vendor_budget",entityId:result.id,metadata:{serviceCode:data.serviceCode ?? null,periodMonth:data.periodMonth,currency:data.currency,previousLimitMinor:result.previousLimitMinor,limitMinor:data.limitMinor,updated:result.updated} });
    return { budgetId:result.id,limitMinor:data.limitMinor,updated:result.updated };
  });

export const submitVendorExpense = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(expenseSchema)
  .handler(async ({ context,data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    if (data.periodEnd < data.periodStart) throw new Error("Expense period is invalid");
    if (data.periodStart.slice(0,7) !== data.periodEnd.slice(0,7)) {
      throw new Error("Vendor expense period must fit within one calendar month for monthly budget enforcement");
    }
    const sql = await getSql();
    const rows = await sql.query<ExpenseMutationRow>(
      "insert into public.bridge_vendor_expenses(service_code,expense_type,period_start,period_end,currency,subtotal_minor,tax_minor,vendor_invoice_reference,evidence_reference,description,requested_by,idempotency_key) select $1,$2,$3::date,$4::date,$5,$6,$7,$8,$9,$10,$11,$12 where exists(select 1 from public.bridge_vendor_services where service_code=$1 and status='ACTIVE') on conflict(idempotency_key) do nothing returning id,status,total_minor",
      [data.serviceCode,data.expenseType,data.periodStart,data.periodEnd,data.currency,data.subtotalMinor,data.taxMinor,data.invoiceReference ?? null,data.evidenceReference ?? null,data.description,actor.userId,data.idempotencyKey],
    );
    if (!rows[0]) {
      const existing = await sql.query<{ id: string; status: string; total_minor: NumericValue; service_code: string; expense_type: string; period_start: TimestampValue; period_end: TimestampValue; currency: string; subtotal_minor: NumericValue; tax_minor: NumericValue; description: string }>("select id,status,total_minor,service_code,expense_type,period_start,period_end,currency,subtotal_minor,tax_minor,description from public.bridge_vendor_expenses where idempotency_key=$1",[data.idempotencyKey]);
      if (!existing[0]) throw new Error("Vendor service missing or inactive");
      const prior = existing[0];
      const sameRequest =
        prior.service_code === data.serviceCode &&
        prior.expense_type === data.expenseType &&
        String(prior.period_start).slice(0,10) === data.periodStart &&
        String(prior.period_end).slice(0,10) === data.periodEnd &&
        prior.currency === data.currency &&
        Number(prior.subtotal_minor) === data.subtotalMinor &&
        Number(prior.tax_minor) === data.taxMinor &&
        prior.description === data.description;
      if (!sameRequest) throw new Error("Idempotency key was already used for a different expense payload");
      return { expense:{id:prior.id,status:prior.status,total_minor:prior.total_minor},duplicate:true };
    }
    await sql.query("insert into public.bridge_vendor_expense_events(expense_id,event_type,actor_user_id,reason,metadata) values($1,'SUBMITTED',$2,$3,$4::jsonb)",[rows[0].id,actor.userId,data.description,JSON.stringify({serviceCode:data.serviceCode})]);
    await writeAudit({ actorUserId:actor.userId,action:"finance.vendor_expense_submitted",entityType:"bridge_vendor_expense",entityId:rows[0].id,metadata:{serviceCode:data.serviceCode,totalMinor:rows[0].total_minor,currency:data.currency} });
    return { expense:rows[0],duplicate:false };
  });

export const decideVendorExpense = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(decisionSchema)
  .handler(async ({ context,data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    const result = await sql.transaction(async (tx) => {
      const rows = await tx.query<ExpenseDecisionRow>("select id,service_code,period_start,currency,total_minor,status from public.bridge_vendor_expenses where id=$1 for update",[data.expenseId]);
      const expense = rows[0];
      if (!expense || expense.status !== "PENDING_APPROVAL") throw new Error("Expense is not awaiting approval");
      if (data.decision === "APPROVED") {
        const month = String(expense.period_start).slice(0,7) + "-01";
        const budgets = await tx.query<BudgetCapRow>(
          "select id,service_code,budget_limit_minor from public.bridge_vendor_budgets where currency=$1 and period_month=$2::date and (service_code=$3 or service_code is null) order by service_code nulls first for update",
          [expense.currency,month,expense.service_code],
        );
        if (!budgets.length) throw new Error("No monthly budget configured; expense approval is blocked");
        // Enforce both the global cap and the vendor-specific cap when both exist.
        for (const budget of budgets) {
          const spent = await tx.query<AmountRow>(
            "select coalesce(sum(total_minor),0)::bigint as committed_minor from public.bridge_vendor_expenses where currency=$1 and period_start >= $2::date and period_start < ($2::date + interval '1 month') and status in ('APPROVED','PAID') and id<>$3 and ($4::text is null or service_code=$4)",
            [expense.currency,month,expense.id,budget.service_code],
          );
          const pending = await tx.query<PendingAmountRow>(
            "select coalesce(sum(total_minor),0)::bigint as pending_minor from public.bridge_vendor_expenses where currency=$1 and period_start >= $2::date and period_start < ($2::date + interval '1 month') and status='PENDING_APPROVAL' and id<>$3 and ($4::text is null or service_code=$4)",
            [expense.currency,month,expense.id,budget.service_code],
          );
          const committed = Number(spent[0]?.committed_minor ?? 0);
          const awaiting = Number(pending[0]?.pending_minor ?? 0);
          if (committed + awaiting + Number(expense.total_minor) > Number(budget.budget_limit_minor)) {
            throw new Error("Monthly vendor budget exceeded; approval denied");
          }
        }
      }
      const updated = await tx.query<ExpenseMutationRow>(
        "update public.bridge_vendor_expenses set status=$2,decided_by=$3,decision_reason=$4,decided_at=now() where id=$1 and status='PENDING_APPROVAL' returning id,status,total_minor",
        [expense.id,data.decision,actor.userId,data.reason],
      );
      if (!updated[0]) throw new Error("Expense decision raced; reload and retry");
      await tx.query(
        "insert into public.bridge_vendor_expense_events(expense_id,event_type,actor_user_id,reason,metadata) values($1,$2,$3,$4,$5::jsonb)",
        [expense.id,data.decision,data.decision === "APPROVED" ? actor.userId : actor.userId,data.reason,JSON.stringify({totalMinor:expense.total_minor,currency:expense.currency})],
      );
      return updated[0];
    });
    await writeAudit({ actorUserId:actor.userId,action:data.decision === "APPROVED" ? "finance.vendor_expense_approved" : "finance.vendor_expense_rejected",entityType:"bridge_vendor_expense",entityId:data.expenseId,metadata:{reason:data.reason,totalMinor:result.total_minor} });
    return result;
  });


const paidSchema = z.object({
  expenseId: z.string().uuid(),
  paymentReference: z.string().min(2).max(160),
  paidAt: z.string().regex(/^\\d{4}-\\d{2}-\\d{2}$/),
});

export const markVendorExpensePaid = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(paidSchema)
  .handler(async ({ context,data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    const result = await sql.transaction(async (tx) => {
      const rows = await tx.query<PaidExpenseRow>("select id,status,total_minor,currency from public.bridge_vendor_expenses where id=$1 for update",[data.expenseId]);
      const expense = rows[0];
      if (!expense || expense.status !== "APPROVED") throw new Error("Only an approved vendor expense can be marked paid");
      const updated = await tx.query<PaidExpenseRow>("update public.bridge_vendor_expenses set status='PAID',paid_at=$2::date where id=$1 and status='APPROVED' returning id,status,total_minor,currency",[data.expenseId,data.paidAt]);
      if (!updated[0]) throw new Error("Expense payment state changed; reload and retry");
      await tx.query("insert into public.bridge_vendor_expense_events(expense_id,event_type,actor_user_id,reason,metadata) values($1,'MARKED_PAID',$2,$3,$4::jsonb)",[data.expenseId,actor.userId,"Payment evidence recorded",JSON.stringify({paymentReference:data.paymentReference,paidAt:data.paidAt})]);
      return updated[0];
    });
    await writeAudit({actorUserId:actor.userId,action:"finance.vendor_expense_marked_paid",entityType:"bridge_vendor_expense",entityId:data.expenseId,metadata:{paymentReference:data.paymentReference,paidAt:data.paidAt,totalMinor:result.total_minor,currency:result.currency}});
    return result;
  });

const usageSchema = z.object({
  serviceCode: z.string().regex(/^[A-Z][A-Z0-9_]{1,39}$/),
  metricCode: z.string().min(2).max(80),
  metricValue: z.number().nonnegative(),
  unit: z.string().min(1).max(40),
  observedAt: z.string().datetime(),
  source: z.enum(["MANUAL","VENDOR_INVOICE"]),
  sourceReference: z.string().max(200).nullable().optional(),
  evidence: z.record(z.string(),z.unknown()).default({}),
});

export const recordVendorUsageSnapshot = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(usageSchema)
  .handler(async ({ context,data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireSuperAdmin(actor);
    const sql = await getSql();
    const rows = await sql.query<{ id: string }>(
      "insert into public.bridge_vendor_usage_snapshots(service_code,metric_code,metric_value,unit,observed_at,source,source_reference,evidence,recorded_by) select $1,$2,$3,$4,$5::timestamptz,$6,$7,$8::jsonb,$9 where exists(select 1 from public.bridge_vendor_services where service_code=$1) on conflict(service_code,metric_code,observed_at,source) do nothing returning id",
      [data.serviceCode,data.metricCode,data.metricValue,data.unit,data.observedAt,data.source,data.sourceReference ?? null,JSON.stringify(data.evidence),actor.userId],
    );
    if (!rows[0]) throw new Error("Usage snapshot already recorded or vendor service does not exist");
    await writeAudit({actorUserId:actor.userId,action:"finance.vendor_usage_recorded",entityType:"bridge_vendor_usage_snapshot",entityId:rows[0].id,metadata:{serviceCode:data.serviceCode,metricCode:data.metricCode,metricValue:data.metricValue,unit:data.unit,source:data.source}});
    return {snapshotId:rows[0].id,recorded:true};
  });
