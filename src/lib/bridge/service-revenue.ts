import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { randomBytes, createHash } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission, canOperateOnTitle } from "./rbac";
import { loadTitle } from "./titles";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";
import { bridgeEnv } from "./env";
import { paymentVerifyBody, verifyRazorpaySignature } from "./razorpay-crypto";
import { destinationSchema, detectRequiredWork, type DetectedAsset, type RequiredWork } from "./service-pricing";
import { calculateServiceLine, calculateRefundSplit, calculateNetProfit } from "./commercial-math";

const quoteInputSchema = z.object({
  titleId: z.string().min(8),
  destinations: z.array(destinationSchema).min(1).max(20),
  subtitleLanguages: z.array(z.string().min(2).max(80)).max(10).default([]),
  requestedDubbingLanguages: z.array(z.string().min(2).max(80)).max(10).default([]),
});

type ActiveRate = {
  id: string;
  base_price_paise: number | null;
  minimum_price_paise: number | null;
  version: number;
  cost_basis_paise: number | null;
  target_margin_percent: number | null;
  pricing_config: Record<string, unknown>;
};

type CatalogRow = {
  name: string;
  classification: "BILLABLE" | "INCLUDED" | "INTERNAL" | "PASS_THROUGH";
  pricing_method: string;
  unit_label: string;
};

type RazorpayPayment = {
  id: string;
  order_id: string;
  status: string;
  amount: number;
  currency: string;
  fee?: number | null;
  tax?: number | null;
  method?: string | null;
};

async function loadAssetEvidence(titleId: string) {
  const sql = await getSql();
  return sql.query<{
    kind: string;
    ready: boolean;
    source: DetectedAsset["source"];
    language: string | null;
  }>(
    "select kind, true as ready, 'legacy_asset'::text as source, null::text as language from public.bridge_assets where title_id=$1 union all select case when asset_group='VIDEO' then 'master' when asset_group='AUDIO' then 'audio' when asset_group='SUBTITLE' then 'subtitle' when asset_group='ARTWORK' then 'poster' else lower(asset_group) end as kind, (processing_state='PASSED') as ready, 'asset_version'::text as source, language from public.bridge_asset_versions where title_id=$1",
    [titleId],
  );
}

async function loadQcPassed(titleId: string) {
  const sql = await getSql();
  const rows = await sql.query<{ passed: boolean }>(
    "select exists (select 1 from public.bridge_qc_cases where title_id=$1 and status='PASSED') as passed",
    [titleId],
  );
  return rows[0]?.passed === true;
}

async function getActiveRate(serviceCode: string) {
  const sql = await getSql();
  const rows = await sql.query<ActiveRate>(
    "select id,base_price_paise,minimum_price_paise,version,cost_basis_paise,target_margin_percent,pricing_config from public.bridge_service_rates where service_code=$1 and active=true and currency='INR' and effective_from<=now() and (effective_to is null or effective_to>now()) order by effective_from desc,version desc limit 1",
    [serviceCode],
  );
  if (!rows[0] || rows[0].base_price_paise === null) {
    throw new Error("RATE_CONFIGURATION_REQUIRED:" + serviceCode);
  }
  return rows[0];
}

async function getCatalog(serviceCode: string) {
  const sql = await getSql();
  const rows = await sql.query<CatalogRow>(
    "select name,classification,pricing_method,unit_label from public.bridge_service_catalog where code=$1 and active=true limit 1",
    [serviceCode],
  );
  if (!rows[0]) throw new Error("SERVICE_NOT_ACTIVE:" + serviceCode);
  return rows[0];
}

/**
 * Tax must never be guessed from a generic active INR row.
 * bridge_tax_rates currently has no service classification column, so
 * quote creation stays closed until an approved service-to-tax mapping exists.
 */
async function getTaxRate(_serviceCodes: string[]) {
  throw new Error("TAX_CONFIGURATION_REQUIRED: explicit service tax classification is not configured");
}

function quantityFor(method: string, requestedQuantity: number) {
  return [
    "PER_FINISHED_MINUTE",
    "PER_DESTINATION",
    "PER_LANGUAGE",
    "PER_REVISION",
    "PER_GB",
    "PER_HOUR",
    "PER_MONTH",
    "PER_TRANSACTION",
    "PER_ASSET",
  ].includes(method)
    ? requestedQuantity
    : 1;
}

function safeAmount(value: unknown) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) throw new Error("Invalid money amount");
  return Math.round(amount);
}

function ledgerKey(parts: string[]) {
  return parts.join(":").slice(0, 240);
}

async function insertLedger(
  sql: Awaited<ReturnType<typeof getSql>>,
  row: {
    titleId: string | null;
    orderId: string | null;
    paymentId: string | null;
    serviceCode?: string | null;
    entryType: "REVENUE" | "INTERNAL_COST" | "PASS_THROUGH" | "TAX" | "PAYMENT_FEE" | "REFUND" | "CHARGEBACK" | "CHARGEBACK_REVERSAL" | "SETTLEMENT";
    classification: "BILLABLE" | "INCLUDED" | "INTERNAL" | "PASS_THROUGH";
    amountPaise: number;
    reference?: string | null;
    idempotencyKey: string;
    sourceEventId?: string | null;
    metadata?: Record<string, unknown>;
  },
) {
  await sql.query(
    "insert into public.bridge_financial_ledger(title_id,service_order_id,payment_id,service_code,entry_type,classification,amount_paise,currency,reference,metadata,idempotency_key,source_event_id) values($1,$2,$3,$4,$5,$6,$7,'INR',$8,$9::jsonb,$10,$11) on conflict(idempotency_key) do nothing",
    [
      row.titleId,
      row.orderId,
      row.paymentId,
      row.serviceCode ?? null,
      row.entryType,
      row.classification,
      safeAmount(row.amountPaise),
      row.reference ?? null,
      JSON.stringify(row.metadata ?? {}),
      row.idempotencyKey,
      row.sourceEventId ?? null,
    ],
  );
}

async function applySettlementRules(
  sql: Awaited<ReturnType<typeof getSql>>,
  orderId: string,
  titleId: string,
  subtotalPaise: number,
  taxPaise: number,
  sourceEventId?: string | null,
) {
  const rules = await sql.query<{
    id: string;
    beneficiary_type: string;
    beneficiary_user_id: string | null;
    basis: "REVENUE" | "NET_AFTER_TAX" | "NET_AFTER_COSTS";
    percentage_bps: number | null;
    fixed_amount_paise: number | null;
  }>(
    "select distinct on (beneficiary_type, beneficiary_user_id) id,beneficiary_type,beneficiary_user_id,basis,percentage_bps,fixed_amount_paise from public.bridge_service_settlement_rules where (title_id=$1 or title_id is null) and active=true and effective_from<=now() and (effective_to is null or effective_to>now()) order by beneficiary_type,beneficiary_user_id,(title_id is null),effective_from desc,version desc,id",
    [titleId],
  );

  const actualCosts = await sql.query<{ amount_paise: number }>(
    "select coalesce(sum(amount_paise),0) as amount_paise from public.bridge_service_costs where order_id=$1 and cost_type='INTERNAL_COST'",
    [orderId],
  );
  const internalCosts = Number(actualCosts[0]?.amount_paise ?? 0);

  for (const rule of rules) {
    const basisAmount =
      rule.basis === "REVENUE"
        ? subtotalPaise
        : rule.basis === "NET_AFTER_TAX"
          ? Math.max(0, subtotalPaise - taxPaise)
          : Math.max(0, subtotalPaise - taxPaise - internalCosts);

    const amount = rule.fixed_amount_paise != null
      ? Number(rule.fixed_amount_paise)
      : Math.round(basisAmount * Number(rule.percentage_bps ?? 0) / 10000);

    if (amount <= 0) continue;

    await sql.query(
      "insert into public.bridge_service_settlement_lines(order_id,rule_id,beneficiary_type,beneficiary_user_id,basis,percentage_bps,amount_paise,status) values($1,$2,$3,$4,$5,$6,$7,'PENDING') on conflict(order_id,beneficiary_type,beneficiary_user_id) do nothing",
      [
        orderId,
        rule.id,
        rule.beneficiary_type,
        rule.beneficiary_user_id,
        rule.basis,
        rule.percentage_bps,
        amount,
      ],
    );

    await insertLedger(sql, {
      titleId,
      orderId,
      paymentId: null,
      entryType: "SETTLEMENT",
      classification: "INTERNAL",
      amountPaise: amount,
      reference: "settlement:" + rule.beneficiary_type,
      idempotencyKey: ledgerKey(["settlement", orderId, rule.id]),
      sourceEventId,
      metadata: {
        beneficiaryType: rule.beneficiary_type,
        beneficiaryUserId: rule.beneficiary_user_id,
        basis: rule.basis,
        percentageBps: rule.percentage_bps,
      },
    });
  }
}

export const createServiceQuote = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(quoteInputSchema)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "service.quote_create");

    const title = await loadTitle(data.titleId);
    if (!title || !canOperateOnTitle(actor, title, "title.read_own", "title.read_catalog")) {
      throw new Error("Not found");
    }

    const assets = await loadAssetEvidence(title.id);
    const qcPassed = await loadQcPassed(title.id);
    const plan = detectRequiredWork({
      runtimeMinutes: title.runtimeMinutes,
      destinations: data.destinations,
      assets,
      subtitleLanguages: data.subtitleLanguages,
      requestedDubbingLanguages: data.requestedDubbingLanguages,
      qcPassed,
    });

    const lines: Array<{
      serviceCode: string;
      rateId: string;
      rateVersion: number;
      classification: CatalogRow["classification"];
      pricingMethod: string;
      unitLabel: string;
      quantity: number;
      unitPricePaise: number;
      lineTotalPaise: number;
      costBasisPaise: number;
      estimatedMarginPaise: number;
      evidence: RequiredWork;
    }> = [];

    for (const work of plan.requiredWork) {
      const [rate, catalog] = await Promise.all([
        getActiveRate(work.serviceCode),
        getCatalog(work.serviceCode),
      ]);

      const quantity = quantityFor(catalog.pricing_method, work.quantity);
      const lineFinancials = calculateServiceLine({
        unitPricePaise: safeAmount(rate.base_price_paise),
        minimumPricePaise: safeAmount(rate.minimum_price_paise ?? 0),
        quantity,
        costBasisPaise: safeAmount(rate.cost_basis_paise ?? 0),
      });
      const unitPrice = safeAmount(rate.base_price_paise);
      const lineTotal = lineFinancials.lineTotalPaise;
      const estimatedCost = lineFinancials.costPaise;
      lines.push({
        serviceCode: work.serviceCode,
        rateId: rate.id,
        rateVersion: rate.version,
        classification: catalog.classification,
        pricingMethod: catalog.pricing_method,
        unitLabel: catalog.unit_label,
        quantity,
        unitPricePaise: unitPrice,
        lineTotalPaise: lineTotal,
        costBasisPaise: estimatedCost,
        estimatedMarginPaise: lineFinancials.estimatedMarginPaise,
        evidence: work,
      });
    }

    const subtotal = lines
      .filter((x) => x.classification === "BILLABLE" || x.classification === "PASS_THROUGH")
      .reduce((sum, x) => sum + x.lineTotalPaise, 0);

    const estimatedCost = lines.reduce((sum, x) => sum + x.costBasisPaise, 0);
    const estimatedMargin = subtotal - estimatedCost;
    const tax = await getTaxRate(lines.map((line) => line.serviceCode));
    const taxPaise = Math.round(subtotal * Number(tax.rate_percent) / 100);
    const total = subtotal + taxPaise;

    const sql = await getSql();
    const quoteNumber =
      "CRQ-" +
      new Date().toISOString().slice(0, 10).replaceAll("-", "") +
      "-" +
      randomBytes(4).toString("hex").toUpperCase();

    const quote = await sql.query<{ id: string }>(
      "insert into public.bridge_service_quotes(quote_number,user_id,title_id,status,runtime_minutes,selected_destinations,detected_assets,required_work,pricing_snapshot,subtotal_paise,tax_paise,total_paise,estimated_cost_paise,estimated_margin_paise) values($1,$2,$3,'QUOTED',$4,$5::jsonb,$6::jsonb,$7::jsonb,$8::jsonb,$9,$10,$11,$12,$13) returning id",
      [
        quoteNumber,
        actor.userId,
        title.id,
        title.runtimeMinutes,
        JSON.stringify(data.destinations),
        JSON.stringify(plan.detectedAssets),
        JSON.stringify(plan.requiredWork),
        JSON.stringify({
          taxRateId: tax.id,
          taxRatePercent: Number(tax.rate_percent),
          rates: lines.map((x) => ({
            serviceCode: x.serviceCode,
            rateId: x.rateId,
            version: x.rateVersion,
            unitPricePaise: x.unitPricePaise,
            costBasisPaise: x.costBasisPaise,
          })),
        }),
        subtotal,
        taxPaise,
        total,
        estimatedCost,
        estimatedMargin,
      ],
    );

    for (const line of lines) {
      await sql.query(
        "insert into public.bridge_service_quote_lines(quote_id,service_code,rate_id,classification,pricing_method,unit_label,quantity,unit_price_paise,line_total_paise,cost_basis_paise,estimated_margin_paise,evidence,pricing_snapshot) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb)",
        [
          quote[0].id,
          line.serviceCode,
          line.rateId,
          line.classification,
          line.pricingMethod,
          line.unitLabel,
          line.quantity,
          line.unitPricePaise,
          line.lineTotalPaise,
          line.costBasisPaise,
          line.estimatedMarginPaise,
          JSON.stringify(line.evidence),
          JSON.stringify({
            rateVersion: line.rateVersion,
            rateId: line.rateId,
            unitPricePaise: line.unitPricePaise,
            costBasisPaise: line.costBasisPaise,
          }),
        ],
      );
    }

    await writeAudit({
      actorUserId: actor.userId,
      action: "service.quote_created",
      entityType: "bridge_service_quote",
      entityId: quote[0].id,
      metadata: { titleId: title.id, quoteNumber, subtotal, taxPaise, total, estimatedCost },
    });

    return {
      quoteId: quote[0].id,
      quoteNumber,
      status: "QUOTED",
      currency: "INR",
      subtotalPaise: subtotal,
      taxPaise,
      totalPaise: total,
      estimatedCostPaise: estimatedCost,
      estimatedMarginPaise: estimatedMargin,
      detectedAssets: plan.detectedAssets,
      requiredWork: plan.requiredWork,
      lines,
    };
  });
