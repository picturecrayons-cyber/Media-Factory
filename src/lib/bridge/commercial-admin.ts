import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";
import { calculateMinimumSellingPricePaise } from "./commercial-math";

// Legal/rights adjudication is never a purchasable service. Keep this guard
// in application code as well as the pending catalogue migration.
const NON_SELLABLE_LEGAL_SERVICE_CODES = new Set([
  "RIGHTS_VERIFY",
  "RIGHTS_COT",
  "RIGHTS_TERRITORY",
  "RIGHTS_WINDOW",
  "RIGHTS_EXCLUSIVITY",
  "RIGHTS_DOCS",
  "RIGHTS_REREVIEW",
]);

const rateInput = z.object({
  serviceCode: z.string().min(2).max(80),
  basePricePaise: z.number().int().nonnegative(),
  minimumPricePaise: z.number().int().nonnegative().optional(),
  costBasisPaise: z.number().int().nonnegative().optional(),
  targetMarginPercent: z.number().min(0).max(99.99).optional(),
  pricingConfig: z.record(z.string(), z.unknown()).default({}),
  sourceNote: z.string().max(500).default(""),
  activate: z.boolean().default(false),
});

export const configureServiceRate = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(rateInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "finance.configure");

    if (data.activate && (data.costBasisPaise === undefined || data.targetMarginPercent === undefined)) {
      throw new Error("ACTIVATION_REQUIRES_VERIFIED_COST_AND_TARGET_MARGIN");
    }
    if (data.activate && data.sourceNote.trim().length < 8) {
      throw new Error("ACTIVATION_REQUIRES_COST_EVIDENCE_REFERENCE");
    }
    const minimumCostBackedPrice = data.costBasisPaise !== undefined && data.targetMarginPercent !== undefined
      ? calculateMinimumSellingPricePaise(data.costBasisPaise, data.targetMarginPercent)
      : null;
    if (data.activate && minimumCostBackedPrice !== null && data.basePricePaise < minimumCostBackedPrice) {
      throw new Error("RATE_BELOW_COST_BACKED_MARGIN_FLOOR");
    }

    if (data.activate && NON_SELLABLE_LEGAL_SERVICE_CODES.has(data.serviceCode)) {
      throw new Error("LEGAL_OR_RIGHTS_REVIEW_CANNOT_BE_SOLD");
    }

    const sql = await getSql();
    const service = await sql.query<{ code: string; classification: string; customer_visible: boolean }>(
      "select code,classification,customer_visible from public.bridge_service_catalog where code=$1 and active=true limit 1",
      [data.serviceCode],
    );
    if (!service[0]) throw new Error("SERVICE_NOT_ACTIVE");
    if (data.activate && !service[0].customer_visible) {
      throw new Error("CUSTOMER_HIDDEN_SERVICE_CANNOT_HAVE_CUSTOMER_RATE");
    }
    if (data.activate && data.basePricePaise <= 0) {
      throw new Error("ACTIVE_CUSTOMER_RATE_MUST_BE_POSITIVE");
    }
    if (data.activate && service[0].classification === "INTERNAL") {
      throw new Error("INTERNAL_SERVICE_CANNOT_HAVE_CUSTOMER_RATE");
    }

    return sql.transaction(async (tx) => {
      await tx.query("select pg_advisory_xact_lock(hashtext($1))", ["bridge-service-rate:" + data.serviceCode]);
      const current = await tx.query<{ version: number }>(
        "select coalesce(max(version),0) as version from public.bridge_service_rates where service_code=$1",
        [data.serviceCode],
      );
      const version = Number(current[0]?.version ?? 0) + 1;

      if (data.activate) {
        await tx.query(
          "update public.bridge_service_rates set active=false,effective_to=coalesce(effective_to,now()) where service_code=$1 and active=true",
          [data.serviceCode],
        );
      }

      const rows = await tx.query<{ id: string }>(
        "insert into public.bridge_service_rates(service_code,version,currency,base_price_paise,minimum_price_paise,cost_basis_paise,target_margin_percent,pricing_config,source_note,active,source,created_by) values($1,$2,'INR',$3,$4,$5,$6,$7::jsonb,$8,$9,'ADMIN_CONFIG',$10) returning id",
        [
          data.serviceCode,
          version,
          data.basePricePaise,
          data.minimumPricePaise ?? 0,
          data.costBasisPaise ?? null,
          data.targetMarginPercent ?? null,
          JSON.stringify(data.pricingConfig),
          data.sourceNote,
          data.activate,
          actor.userId,
        ],
      );

      await writeAudit({
        actorUserId: actor.userId,
        action: "finance.service_rate_configured",
        entityType: "bridge_service_rate",
        entityId: rows[0].id,
        metadata: {
          serviceCode: data.serviceCode,
          version,
          activated: data.activate,
          minimumCostBackedPricePaise: minimumCostBackedPrice,
        },
      }, tx);

      return {
        rateId: rows[0].id,
        serviceCode: data.serviceCode,
        version,
        active: data.activate,
        minimumCostBackedPricePaise: minimumCostBackedPrice,
      };
    });
  });

/** Finance/Super Admin only: private rate card including internal cost and margin data. */
export const listCommercialRateCard = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "finance.read");

    const sql = await getSql();
    const services = await sql.query<{
        code: string;
        name: string;
        category: string;
        classification: string;
        pricing_method: string;
        unit_label: string;
        customer_visible: boolean;
        fulfillment_status: string;
        currency: string | null;
        base_price_paise: number | null;
        minimum_price_paise: number | null;
        cost_basis_paise: number | null;
        target_margin_percent: number | null;
        source_note: string | null;
        version: number | null;
        rate_active: boolean | null;
        active_version: number | null;
        effective_from: string | null;
      }>(
        `select c.code,c.name,c.category,c.classification,c.pricing_method,c.unit_label,
          c.customer_visible,c.fulfillment_status,
          r.currency,r.base_price_paise,r.minimum_price_paise,r.cost_basis_paise,
          r.target_margin_percent,r.source_note,r.version,r.active as rate_active,
          (select active_rate.version from public.bridge_service_rates active_rate
            where active_rate.service_code=c.code and active_rate.active=true
              and active_rate.effective_from<=now()
              and (active_rate.effective_to is null or active_rate.effective_to>now())
            order by active_rate.effective_from desc,active_rate.version desc limit 1) as active_version,
          r.effective_from
        from public.bridge_service_catalog c
        left join lateral (
          select currency,base_price_paise,minimum_price_paise,cost_basis_paise,
            target_margin_percent,source_note,version,active,effective_from
          from public.bridge_service_rates
          where service_code=c.code
          order by version desc,effective_from desc
          limit 1
        ) r on true
        where c.active=true
          and c.customer_visible=true
          and c.classification in ('BILLABLE','PASS_THROUGH')
          and c.category<>'COMMERCIAL'
          and c.code <> all($1::text[])
        order by c.category,c.name`,
        [...NON_SELLABLE_LEGAL_SERVICE_CODES],
    );
    const [rateHistoryRows, taxRates] = await Promise.all([
      sql.query<{
        service_code: string;
        version: number;
        currency: string;
        base_price_paise: number | null;
        minimum_price_paise: number | null;
        cost_basis_paise: number | null;
        target_margin_percent: number | null;
        source_note: string | null;
        active: boolean;
        effective_from: string;
        effective_to: string | null;
        created_at: string;
      }>(
        `select service_code,version,currency,base_price_paise,minimum_price_paise,
          cost_basis_paise,target_margin_percent,source_note,active,effective_from,
          effective_to,created_at
        from public.bridge_service_rates
        where service_code=any($1::text[])
        order by service_code,version desc`,
        services.map((row) => row.code),
      ),
      sql.query<{ id: string; rate_percent: number; active: boolean; effective_from: string; effective_to: string | null; created_at: string }>(
        "select id,rate_percent,active,effective_from,effective_to,created_at from public.bridge_tax_rates where currency='INR' order by created_at desc",
        [],
      ),
    ]);



    return {
      services: services.map((row) => ({
        ...row,
        base_price_paise: row.base_price_paise === null ? null : Number(row.base_price_paise),
        minimum_price_paise: row.minimum_price_paise === null ? null : Number(row.minimum_price_paise),
        cost_basis_paise: row.cost_basis_paise === null ? null : Number(row.cost_basis_paise),
        target_margin_percent: row.target_margin_percent === null ? null : Number(row.target_margin_percent),
        version: row.version === null ? null : Number(row.version),
        active_version: row.active_version === null ? null : Number(row.active_version),
      })),
      rateHistory: rateHistoryRows.map((row) => ({
        serviceCode: row.service_code,
        version: Number(row.version),
        currency: row.currency,
        basePricePaise: row.base_price_paise === null ? null : Number(row.base_price_paise),
        minimumPricePaise: row.minimum_price_paise === null ? null : Number(row.minimum_price_paise),
        costBasisPaise: row.cost_basis_paise === null ? null : Number(row.cost_basis_paise),
        targetMarginPercent: row.target_margin_percent === null ? null : Number(row.target_margin_percent),
        sourceNote: row.source_note,
        active: row.active,
        effectiveFrom: row.effective_from,
        effectiveTo: row.effective_to,
        createdAt: row.created_at,
      })),
      taxRateHistory: taxRates.map((row) => ({
        id: row.id,
        ratePercent: Number(row.rate_percent),
        active: row.active,
        effectiveFrom: row.effective_from,
        effectiveTo: row.effective_to,
        createdAt: row.created_at,
      })),
      activeTaxRate: taxRates.find((row) => row.active) ? {
        id: taxRates.find((row) => row.active)!.id,
        ratePercent: Number(taxRates.find((row) => row.active)!.rate_percent),
        effectiveFrom: taxRates.find((row) => row.active)!.effective_from,
      } : null,
    };
  });

const taxInput = z.object({
  ratePercent: z.number().min(0).max(100),
  activate: z.boolean().default(false),
});

export const configureTaxRate = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(taxInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "finance.configure");

    const sql = await getSql();
    if (data.activate) {
      await sql.query(
        "update public.bridge_tax_rates set active=false,effective_to=coalesce(effective_to,now()) where currency='INR' and active=true",
        [],
      );
    }

    const rows = await sql.query<{ id: string }>(
      "insert into public.bridge_tax_rates(currency,rate_percent,active,created_by) values('INR',$1,$2,$3) returning id",
      [data.ratePercent, data.activate, actor.userId],
    );

    await writeAudit({
      actorUserId: actor.userId,
      action: "finance.tax_rate_configured",
      entityType: "bridge_tax_rate",
      entityId: rows[0].id,
      metadata: { ratePercent: data.ratePercent, activated: data.activate },
    });

    return { taxRateId: rows[0].id, active: data.activate };
  });


const settlementInput = z.object({
  titleId: z.string().min(8).nullable().optional(),
  beneficiaryType: z.enum(["CREATOR","RIGHTS_HOLDER","INVESTOR","DISTRIBUTOR","PARTNER","BRIDGE"]),
  beneficiaryUserId: z.string().min(1).max(160).nullable().optional(),
  basis: z.enum(["REVENUE","NET_AFTER_TAX","NET_AFTER_COSTS"]).default("REVENUE"),
  percentageBps: z.number().int().min(0).max(10000).nullable().optional(),
  fixedAmountPaise: z.number().int().nonnegative().nullable().optional(),
  activate: z.boolean().default(false),
});

export const configureSettlementRule = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(settlementInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "finance.configure");

    if (data.percentageBps == null && data.fixedAmountPaise == null) {
      throw new Error("Settlement rule needs a percentage or fixed amount");
    }

    const sql = await getSql();
    if (data.activate && data.percentageBps != null) {
      const existing = await sql.query<{ percentage_bps: number }>(
        "select coalesce(sum(percentage_bps),0) as percentage_bps from public.bridge_service_settlement_rules where (title_id=$1 or (title_id is null and $1 is null)) and active=true and beneficiary_type<>$2",
        [data.titleId ?? null, data.beneficiaryType],
      );
      const nextTotal = Number(existing[0]?.percentage_bps ?? 0) + data.percentageBps;
      if (nextTotal > 10000) throw new Error("Active settlement percentages exceed 100%");
    }

    const current = await sql.query<{ version: number }>(
      "select coalesce(max(version),0) as version from public.bridge_service_settlement_rules where (title_id=$1 or (title_id is null and $1 is null)) and beneficiary_type=$2",
      [data.titleId ?? null, data.beneficiaryType],
    );
    const version = Number(current[0]?.version ?? 0) + 1;

    if (data.activate) {
      await sql.query(
        "update public.bridge_service_settlement_rules set active=false,effective_to=coalesce(effective_to,now()) where (title_id=$1 or (title_id is null and $1 is null)) and beneficiary_type=$2 and active=true",
        [data.titleId ?? null, data.beneficiaryType],
      );
    }

    const rows = await sql.query<{ id: string }>(
      "insert into public.bridge_service_settlement_rules(title_id,beneficiary_type,beneficiary_user_id,basis,percentage_bps,fixed_amount_paise,active,version,created_by) values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id",
      [
        data.titleId ?? null,
        data.beneficiaryType,
        data.beneficiaryUserId ?? null,
        data.basis,
        data.percentageBps ?? null,
        data.fixedAmountPaise ?? null,
        data.activate,
        version,
        actor.userId,
      ],
    );

    await writeAudit({
      actorUserId: actor.userId,
      action: "finance.settlement_rule_configured",
      entityType: "bridge_service_settlement_rule",
      entityId: rows[0].id,
      metadata: {
        titleId: data.titleId ?? null,
        beneficiaryType: data.beneficiaryType,
        beneficiaryUserId: data.beneficiaryUserId ?? null,
        basis: data.basis,
        percentageBps: data.percentageBps ?? null,
        fixedAmountPaise: data.fixedAmountPaise ?? null,
        activated: data.activate,
      },
    });

    return { ruleId: rows[0].id, active: data.activate, version };
  });
