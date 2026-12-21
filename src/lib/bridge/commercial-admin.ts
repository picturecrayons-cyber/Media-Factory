import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";

const rateInput = z.object({
  serviceCode: z.string().min(2).max(80),
  basePricePaise: z.number().int().nonnegative(),
  minimumPricePaise: z.number().int().nonnegative().optional(),
  costBasisPaise: z.number().int().nonnegative().optional(),
  targetMarginPercent: z.number().min(0).max(100).optional(),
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

    const sql = await getSql();
    const service = await sql.query<{
      code: string;
      fulfillment_status: string;
      fulfillment_note: string | null;
      availability_verified_at: string | null;
    }>(
      "select code,fulfillment_status,fulfillment_note,availability_verified_at from public.bridge_service_catalog where code=$1 and active=true limit 1",
      [data.serviceCode],
    );
    if (!service[0]) throw new Error("SERVICE_NOT_ACTIVE");
    if (data.activate && (
      service[0].fulfillment_status === "UNVERIFIED" ||
      !service[0].availability_verified_at ||
      (service[0].fulfillment_note ?? "").trim().length < 10 ||
      data.costBasisPaise == null ||
      data.costBasisPaise <= 0 ||
      data.targetMarginPercent == null ||
      data.sourceNote.trim().length < 10
    )) {
      throw new Error("RATE_ACTIVATION_REQUIRES_VERIFIED_FULFILMENT_COST_AND_SOURCE_EVIDENCE");
    }

    const current = await sql.query<{ version: number }>(
      "select coalesce(max(version),0) as version from public.bridge_service_rates where service_code=$1",
      [data.serviceCode],
    );
    const version = Number(current[0]?.version ?? 0) + 1;

    if (data.activate) {
      await sql.query(
        "update public.bridge_service_rates set active=false,effective_to=coalesce(effective_to,now()) where service_code=$1 and active=true",
        [data.serviceCode],
      );
    }

    const rows = await sql.query<{ id: string }>(
      "insert into public.bridge_service_rates(service_code,version,currency,base_price_paise,minimum_price_paise,cost_basis_paise,target_margin_percent,pricing_config,source_note,active,source,created_by) values($1,$2,'INR',$3,$4,$5,$6,$7::jsonb,$8,$9,'ADMIN_CONFIG',$10) returning id",
      [
        data.serviceCode,
        version,
        data.basePricePaise,
        data.minimumPricePaise ?? 0,
        data.costBasisPaise ?? 0,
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
      },
    });

    return {
      rateId: rows[0].id,
      serviceCode: data.serviceCode,
      version,
      active: data.activate,
    };
  });

const taxInput = z.object({
  ratePercent: z.number().min(0).max(100),
  activate: z.boolean().default(false),
});

export const configureTaxRate = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(taxInput)
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "finance.configure");
    // The current Testing schema has no tax category, supply type,
    // jurisdiction or verification status. Never create or activate a
    // percentage-only tax record: it could be applied to the wrong supply.
    throw new Error("TAX_CLASSIFICATION_SCHEMA_REQUIRED: add verified tax applicability fields before configuring a rate");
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


export const getFinanceConfiguration = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "finance.read");

    const sql = await getSql();
    const [services, taxRates, settlementRules] = await Promise.all([
      sql.query(
        "select c.code,c.name,c.category,c.classification,c.pricing_method,c.unit_label,c.fulfillment_status,r.id as rate_id,r.version,r.currency,r.base_price_paise,r.minimum_price_paise,r.cost_basis_paise,r.target_margin_percent,r.source_note,r.active,r.effective_from,r.effective_to from public.bridge_service_catalog c left join lateral (select * from public.bridge_service_rates r where r.service_code=c.code and r.active=true and r.effective_from<=now() and (r.effective_to is null or r.effective_to>now()) order by r.effective_from desc,r.version desc limit 1) r on true where c.active=true and c.customer_visible=true order by c.category,c.name",
        [],
      ),
      sql.query(
        "select t.id,t.currency,t.rate_percent,t.active,t.effective_from,t.effective_to,to_jsonb(t)->>'tax_category' as tax_category,to_jsonb(t)->>'supply_type' as supply_type,to_jsonb(t)->>'jurisdiction' as jurisdiction,to_jsonb(t)->>'verification_status' as verification_status from public.bridge_tax_rates t order by t.effective_from desc",
        [],
      ),
      sql.query(
        "select id,title_id,beneficiary_type,beneficiary_user_id,basis,percentage_bps,fixed_amount_paise,active,version,effective_from,effective_to from public.bridge_service_settlement_rules order by created_at desc limit 200",
        [],
      ),
    ]);
    return JSON.parse(JSON.stringify({ services, taxRates, settlementRules }));
  });
