/**
 * Story / Concept submission – server functions (RPC).
 * Pattern matches titles.ts (not named *.server.ts).
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";
import {
  STORY_CONCEPT_ENABLED,
  CURATION_TRANSITIONS,
  type CurationStatus,
  type StoryConceptSubmission,
} from "./story-concept";
import {
  formatInrPaise,
  storyConceptAccess,
  storyConceptCreatorFeePaise,
  storyConceptFeePendingConfirmation,
  storyConceptPaymentState,
  storyConceptTaxConfiguration,
  storyConceptTaxPaise,
  STORY_CONCEPT_PAYMENT_PURPOSE,
} from "./story-concept-credits";
import {
  grantFromCapturedPayment,
  razorpayFetch,
  requireRazorpayKeys,
} from "./payments";
import { paymentVerifyBody, verifyRazorpaySignature } from "./razorpay-crypto";

type ConceptRow = {
  id: string;
  title_id: string;
  logline: string | null;
  synopsis: string | null;
  treatment_url: string | null;
  screenplay_url: string | null;
  genre: string[] | null;
  estimated_budget_range: string | null;
  target_platforms: string[] | null;
  curation_status: string;
  admin_notes: string | null;
  introduced_to_buyers_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
};

function asIso(v: string | Date | null | undefined): string | null {
  if (v == null) return null;
  return v instanceof Date ? v.toISOString() : String(v);
}

function mapConcept(r: ConceptRow): StoryConceptSubmission {
  return {
    id: r.id,
    title_id: r.title_id,
    logline: r.logline,
    synopsis: r.synopsis,
    treatment_url: r.treatment_url,
    screenplay_url: r.screenplay_url,
    genre: r.genre ?? [],
    estimated_budget_range: r.estimated_budget_range,
    target_platforms: r.target_platforms ?? [],
    curation_status: r.curation_status as CurationStatus,
    admin_notes: r.admin_notes,
    introduced_to_buyers_at: asIso(r.introduced_to_buyers_at),
    created_at: asIso(r.created_at) ?? "",
    updated_at: asIso(r.updated_at) ?? "",
  };
}

function slugify(name: string, id: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${base || "concept"}-${id.slice(0, 6)}`;
}

function migrationHint(err: unknown): never {
  const msg = err instanceof Error ? err.message : String(err);
  if (
    /bridge_story_concept_submissions|submission_type|does not exist|undefined_column|undefined_table/i.test(
      msg,
    )
  ) {
    throw new Error(
      "Story/Concept tables are not installed yet. Apply migration 20261027_story_concept_submission.sql on Supabase, then retry.",
    );
  }
  throw err instanceof Error ? err : new Error(msg);
}

function requireCurationStaff(actor: { internalRole?: string | null }) {
  if (!actor.internalRole) throw new Error("Forbidden");
  // Align with rights/QC operators — not read-only viewers.
  assertPermission(actor as Parameters<typeof assertPermission>[0], "title.rights_review");
}

const createPayloadSchema = z.object({
  titleName: z.string().min(1).max(160),
  logline: z.string().min(10).max(500),
  synopsis: z.string().min(40).max(8000),
  genre: z.array(z.string().min(1).max(40)).max(12).default([]),
  estimatedBudgetRange: z.string().max(80).optional(),
  targetPlatforms: z.array(z.string().min(1).max(40)).max(12).default([]),
  treatmentUrl: z.string().url().max(500).optional().or(z.literal("")),
  screenplayUrl: z.string().url().max(500).optional().or(z.literal("")),
  language: z.string().min(2).max(40).default("Malayalam"),
});

export const createStoryConceptSubmission = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(createPayloadSchema)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    if (!STORY_CONCEPT_ENABLED) {
      throw new Error("Story / Concept submissions are not enabled yet.");
    }

    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, actor.internalRole ? "title.ingest_internal" : "title.create");

    const titleId = randomBytes(16).toString("hex");
    const slug = slugify(data.titleName, titleId);
    const sql = await getSql();

    // Studio/internal: unchanged unpaid path. Independent creators must
    // hold a paid submission credit; it is claimed atomically here and
    // consumed only by this submission (released again if creation fails,
    // so abandoning/failing the form never burns a paid credit).
    const access = storyConceptAccess({
      accountType: actor.accountType,
      internalRole: actor.internalRole,
      creditsAvailable: 0,
    });
    if (access.mode === "forbidden") throw new Error("Forbidden");
    let claimedCredit: { id: string; payment_id: string } | null = null;
    if (access.mode === "creator_pay" || access.mode === "creator_credit") {
      const claimed = await sql<{ id: string; payment_id: string }>`
        update bridge_story_concept_credits
        set status = 'consumed', consumed_at = now(), updated_at = now()
        where id = (
          select id from bridge_story_concept_credits
          where user_id = ${actor.userId} and status = 'available'
          order by created_at asc
          limit 1
          for update skip locked
        )
        returning id, payment_id
      `.catch((err) => migrationHint(err));
      claimedCredit = claimed[0] ?? null;
      if (!claimedCredit) {
        throw new Error(
          `A paid Story / Concept submission credit is required (${formatInrPaise(storyConceptCreatorFeePaise())} per submission). Pay on the Story / Concept page, then submit.`,
        );
      }
    }
    const submissionSource = claimedCredit
      ? "creator_paid"
      : actor.internalRole
        ? "internal"
        : "studio";

    let conceptCreated = false;
    try {
      await sql`
        insert into bridge_titles (
          id, slug, name, owner_user_id, owner_account_type, status,
          synopsis, language, content_type, owner_organization_id, submission_type
        ) values (
          ${titleId},
          ${slug},
          ${data.titleName},
          ${actor.userId},
          ${actor.accountType},
          ${"DRAFT"},
          ${data.synopsis},
          ${data.language},
          ${"OTHER"},
          ${actor.accountType === "studio" ? actor.organizationId ?? null : null},
          ${"story_concept"}
        )
      `;

      await sql`
        insert into bridge_title_events (title_id, from_status, to_status, actor_user_id, note)
        values (${titleId}, null, ${"DRAFT"}, ${actor.userId}, ${"story concept submission received"})
      `;

      const conceptRows = await sql<ConceptRow>`
        insert into bridge_story_concept_submissions (
          title_id, logline, synopsis, treatment_url, screenplay_url,
          genre, estimated_budget_range, target_platforms, curation_status,
          credit_id, payment_id, submission_source
        ) values (
          ${titleId},
          ${data.logline},
          ${data.synopsis},
          ${data.treatmentUrl || null},
          ${data.screenplayUrl || null},
          ${data.genre},
          ${data.estimatedBudgetRange ?? null},
          ${data.targetPlatforms},
          ${"PENDING"},
          ${claimedCredit?.id ?? null},
          ${claimedCredit?.payment_id ?? null},
          ${submissionSource}
        )
        returning *
      `;

      const concept = conceptRows[0];
      if (!concept) throw new Error("Story concept create failed");
      // From here the submission exists and the credit is spent, even if a
      // later best-effort step (credit link, audit, notifications) fails.
      // The catch below must not hand the credit back for a retry.
      conceptCreated = true;

      if (claimedCredit) {
        await sql`
          update bridge_story_concept_credits
          set consumed_title_id = ${titleId}, consumed_concept_id = ${concept.id}, updated_at = now()
          where id = ${claimedCredit.id}
        `.catch(() => undefined);
      }

      await writeAudit({
        actorUserId: actor.userId,
        action: "story_concept.create",
        entityType: "bridge_story_concept_submission",
        entityId: concept.id,
        metadata: {
          titleId,
          submissionSource,
          creditId: claimedCredit?.id ?? null,
          paymentId: claimedCredit?.payment_id ?? null,
        },
      }).catch(() => undefined);

      // Confirmation to the submitter + heads-up to Super Admin(s).
      await sql`
        insert into bridge_notifications (
          event_key, recipient_user_id, category, title, message, target_path, source_type, source_id
        ) values (
          ${`story-concept-submitted:${concept.id}:submitter`}, ${actor.userId}, ${"story_concept"},
          ${"Story / Concept submitted"},
          ${`"${data.titleName}" was received and is pending Bridge review. Submission does not guarantee acceptance or production.`},
          ${"/creator"}, ${"bridge_story_concept_submission"}, ${concept.id}
        )
        on conflict (event_key) do nothing
      `.catch(() => undefined);
      const superAdmins = await sql<{ user_id: string }>`
        select user_id from bridge_profiles where internal_role = 'super_admin'
      `.catch(() => [] as Array<{ user_id: string }>);
      for (const admin of superAdmins) {
        if (admin.user_id === actor.userId) continue;
        await sql`
          insert into bridge_notifications (
            event_key, recipient_user_id, category, title, message, target_path, source_type, source_id
          ) values (
            ${`story-concept-submitted:${concept.id}:${admin.user_id}`}, ${admin.user_id}, ${"story_concept"},
            ${"New Story / Concept submission"},
            ${`"${data.titleName}" (${submissionSource === "creator_paid" ? "paid creator" : submissionSource}) is pending curation review.`},
            ${"/admin/workstations"}, ${"bridge_story_concept_submission"}, ${concept.id}
          )
          on conflict (event_key) do nothing
        `.catch(() => undefined);
      }

      return {
        titleId,
        concept: mapConcept(concept),
      };
    } catch (err) {
      if (claimedCredit && !conceptCreated) {
        // Creation failed before any submission existed: hand the paid
        // credit back. If the concept was created, the credit stays
        // consumed so a retry cannot reuse the same payment.
        await sql`
          update bridge_story_concept_credits
          set status = 'available', consumed_at = null, updated_at = now()
          where id = ${claimedCredit.id} and consumed_concept_id is null
        `.catch(() => undefined);
      }
      migrationHint(err);
    }
  });

export const listMyStoryConcepts = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();

    try {
      const rows = await sql<ConceptRow & { title_name: string }>`
        select c.*, t.name as title_name
        from bridge_story_concept_submissions c
        join bridge_titles t on t.id = c.title_id
        where t.owner_user_id = ${actor.userId}
           or (
             t.owner_account_type = 'studio'
             and t.owner_organization_id is not null
             and t.owner_organization_id = ${actor.organizationId ?? null}
           )
        order by c.created_at desc
        limit 100
      `;

      return {
        concepts: rows.map((r) => ({
          ...mapConcept(r),
          titleName: r.title_name,
        })),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/bridge_story_concept_submissions|does not exist|undefined_table/i.test(msg)) {
        return { concepts: [] };
      }
      throw err;
    }
  });

export const listPendingStoryConcepts = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireCurationStaff(actor);

    const sql = await getSql();
    try {
      const rows = await sql<
        ConceptRow & {
          title_name: string;
          owner_user_id: string;
          submission_source: string | null;
          payment_id: string | null;
          payment_amount_paise: number | null;
          payment_status: string | null;
          provider_payment_id: string | null;
          credit_status: string | null;
        }
      >`
        select c.*, t.name as title_name, t.owner_user_id,
          c.submission_source, c.payment_id,
          p.amount_paise as payment_amount_paise, p.status as payment_status,
          p.provider_payment_id, cr.status as credit_status
        from bridge_story_concept_submissions c
        join bridge_titles t on t.id = c.title_id
        left join bridge_payments p on p.id = c.payment_id
        left join bridge_story_concept_credits cr on cr.id = c.credit_id
        where c.curation_status in ('PENDING', 'UNDER_REVIEW', 'APPROVED', 'INTRODUCED_TO_BUYERS', 'REJECTED')
        order by c.created_at asc
        limit 200
      `;

      return {
        concepts: rows.map((r) => ({
          ...mapConcept(r),
          titleName: r.title_name,
          ownerUserId: r.owner_user_id,
          submissionSource: r.submission_source,
          paymentId: r.payment_id,
          paymentAmountPaise: r.payment_amount_paise,
          paymentStatus: r.payment_status,
          providerPaymentId: r.provider_payment_id,
          creditStatus: r.credit_status,
        })),
      };
    } catch (err) {
      migrationHint(err);
    }
  });

export const updateStoryConceptCuration = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: z.string().uuid(),
      status: z.enum(["PENDING", "UNDER_REVIEW", "APPROVED", "REJECTED", "INTRODUCED_TO_BUYERS"]),
      adminNotes: z.string().max(2000).optional(),
    }),
  )
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireCurationStaff(actor);

    const sql = await getSql();
    try {
      const existing = await sql<ConceptRow>`
        select * from bridge_story_concept_submissions where id = ${data.id} limit 1
      `;
      const current = existing[0];
      if (!current) throw new Error("Not found");

      const from = current.curation_status as CurationStatus;
      const allowed = CURATION_TRANSITIONS[from] ?? [];
      if (!allowed.includes(data.status)) {
        throw new Error(`Invalid curation transition: ${from} → ${data.status}`);
      }

      const rows = await sql<ConceptRow>`
        update bridge_story_concept_submissions
        set
          curation_status = ${data.status},
          admin_notes = ${data.adminNotes ?? null},
          updated_at = now(),
          introduced_to_buyers_at = case
            when ${data.status} = 'INTRODUCED_TO_BUYERS' then coalesce(introduced_to_buyers_at, now())
            else introduced_to_buyers_at
          end
        where id = ${data.id}
        returning *
      `;

      const concept = rows[0];
      if (!concept) throw new Error("Not found");

      await writeAudit({
        actorUserId: actor.userId,
        action: "story_concept.curation_update",
        entityType: "bridge_story_concept_submission",
        entityId: concept.id,
        metadata: { from, status: data.status },
      });

      // Notify only the verified owner. The existing role-scoped inbox
      // reads bridge_notifications and validates target paths server-side.
      const ownerRows = await sql<{ owner_user_id: string; title_name: string }>`
        select owner_user_id, name as title_name
        from bridge_titles
        where id = ${concept.title_id}
        limit 1
      `.catch(() => [] as Array<{ owner_user_id: string; title_name: string }>);
      const owner = ownerRows[0];
      if (owner?.owner_user_id) {
        const statusLabel = data.status.toLowerCase().replaceAll("_", " ");
        await sql`
          insert into bridge_notifications (
            event_key, recipient_user_id, category, title, message,
            target_path, source_type, source_id
          ) values (
            ${`story-concept-status:${concept.id}:${concept.updated_at}`},
            ${owner.owner_user_id},
            ${"story_concept"},
            ${"Story / Concept status updated"},
            ${`"${owner.title_name}" is now ${statusLabel}. Open your Bridge dashboard for the latest update.`},
            ${"/creator"},
            ${"bridge_story_concept_submission"},
            ${concept.id}
          )
          on conflict (event_key) do nothing
        `.catch(() => undefined);
      }

      return { concept: mapConcept(concept) };
    } catch (err) {
      migrationHint(err);
    }
  });

/**
 * Public price label for marketing surfaces (homepage pricing strip).
 * Same server-authoritative fee as checkout — never hardcode the amount
 * in client copy, or an env override would advertise a stale price.
 */
export const getPublicStoryConceptFee = createServerFn({ method: "GET" }).handler(async () => {
  const feePaise = storyConceptCreatorFeePaise();
  return { feePaise, feeLabel: formatInrPaise(feePaise), currency: "INR" };
});

/**
 * Access + price + credit balance for the signed-in account. The fee is
 * server-authoritative (single config point in story-concept-credits.ts);
 * the client only displays what this returns.
 */
export const getStoryConceptAccess = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    let creditsAvailable = 0;
    let creditsTableReady = true;
    try {
      const rows = await sql<{ count: number }>`
        select count(*)::int as count from bridge_story_concept_credits
        where user_id = ${actor.userId} and status = 'available'
      `;
      creditsAvailable = rows[0]?.count ?? 0;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/bridge_story_concept_credits|does not exist|undefined_table/i.test(msg)) {
        throw err;
      }
      // Migration not applied yet: fail closed. Reporting enabled here
      // would open Razorpay checkout for a credit that cannot be granted.
      creditsTableReady = false;
    }
    const access = storyConceptAccess({
      accountType: actor.accountType,
      internalRole: actor.internalRole,
      creditsAvailable,
    });
    const feePaise = storyConceptCreatorFeePaise();
    const tax = storyConceptTaxConfiguration();
    return {
      enabled: STORY_CONCEPT_ENABLED && creditsTableReady,
      accountType: actor.accountType,
      mode: access.mode,
      canSubmit: access.canSubmit,
      needsPayment: access.needsPayment,
      creditsAvailable,
      feePaise,
      feeLabel: formatInrPaise(feePaise),
      feePendingConfirmation: storyConceptFeePendingConfirmation(),
      taxConfigurationReady: tax.ready,
      checkoutAvailable: tax.ready && STORY_CONCEPT_ENABLED && creditsTableReady,
      taxStatusLabel: tax.ready ? "Tax treatment verified" : "Checkout pending tax verification",
      currency: "INR",
    };
  });

/**
 * Create a Razorpay order for one creator Story/Concept submission credit.
 * Amount is fixed server-side; the client cannot tamper price or credit.
 * Idempotent on (user, purpose, idempotencyKey) like license orders.
 */
export const createStoryConceptOrder = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ idempotencyKey: z.string().min(8).max(80) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    if (!STORY_CONCEPT_ENABLED) {
      throw new Error("Story / Concept submissions are not enabled yet.");
    }
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || actor.accountType !== "independent_creator") {
      throw new Error("Paid Story / Concept submission is for creator accounts.");
    }
    assertPermission(actor, "title.create");
    const tax = storyConceptTaxConfiguration();
    if (!tax.ready || tax.rateBps === null || !tax.evidenceRef) {
      throw new Error("Story / Concept checkout is temporarily unavailable while the applicable GST treatment is verified. The approved base price remains ₹1,499 + GST; no payment has been initiated.");
    }
    const baseAmountPaise = storyConceptCreatorFeePaise();
    const taxAmountPaise = storyConceptTaxPaise(baseAmountPaise, tax.rateBps);
    const amountPaise = baseAmountPaise + taxAmountPaise;
    // Fail closed before checkout if the credits migration is not applied:
    // a captured payment must never land without a grantable credit.
    const probeSql = await getSql();
    try {
      await probeSql`select 1 from bridge_story_concept_credits limit 1`;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/bridge_story_concept_credits|does not exist|undefined_table/i.test(msg)) {
        throw new Error("Story / Concept submissions are not enabled yet.");
      }
      throw err;
    }
    const { keyId } = requireRazorpayKeys();
    const sql = await getSql();

    const existing = await sql<{
      id: string;
      provider_order_id: string | null;
      amount_paise: number;
      status: string;
    }>`
      select id, provider_order_id, amount_paise, status from bridge_payments
      where user_id = ${actor.userId}
        and purpose = ${STORY_CONCEPT_PAYMENT_PURPOSE}
        and idempotency_key = ${data.idempotencyKey}
      limit 1
    `;
    if (existing[0]?.provider_order_id) {
      if (existing[0].amount_paise !== amountPaise) {
        throw new Error("This checkout belongs to an earlier price or tax configuration. Start a fresh checkout; the earlier order has not been changed.");
      }
      return {
        orderId: existing[0].provider_order_id,
        amountPaise: existing[0].amount_paise,
        currency: "INR",
        keyId,
        paymentRecordId: existing[0].id,
        alreadyCaptured: existing[0].status === "captured",
      };
    }

    // Authenticated account-level abuse control. Idempotent retries above
    // remain safe; new order creation is capped at five per 15 minutes.
    const recentOrders = await sql<{ count: number }>`
      select count(*)::int as count
      from bridge_payments
      where user_id = ${actor.userId}
        and purpose = ${STORY_CONCEPT_PAYMENT_PURPOSE}
        and created_at > now() - interval '15 minutes'
    `;
    if ((recentOrders[0]?.count ?? 0) >= 5) {
      throw new Error("Too many checkout attempts. Please wait 15 minutes before trying again.");
    }

    const rz = await razorpayFetch<{ id: string; amount: number; currency: string }>(
      "/orders",
      {
        method: "POST",
        body: JSON.stringify({
          amount: amountPaise,
          currency: "INR",
          receipt: data.idempotencyKey.slice(0, 40),
          notes: {
            purpose: STORY_CONCEPT_PAYMENT_PURPOSE,
            userId: actor.userId,
            baseAmountPaise: String(baseAmountPaise),
            taxAmountPaise: String(taxAmountPaise),
            taxRateBps: String(tax.rateBps),
            taxEvidenceRef: tax.evidenceRef.slice(0, 200),
          },
        }),
      },
    );

    const id = randomBytes(16).toString("hex");
    const inserted = await sql<{ id: string }>`
      insert into bridge_payments (
        id, user_id, title_id, purpose, provider_order_id, amount_paise, currency, status, idempotency_key
      ) values (
        ${id}, ${actor.userId}, ${null}, ${STORY_CONCEPT_PAYMENT_PURPOSE}, ${rz.id},
        ${amountPaise}, ${"INR"}, ${"created"}, ${data.idempotencyKey}
      )
      on conflict (user_id, purpose, idempotency_key) do nothing
      returning id
    `;
    if (!inserted[0]) {
      const winner = await sql<{
        id: string;
        provider_order_id: string | null;
        amount_paise: number;
        status: string;
      }>`
        select id, provider_order_id, amount_paise, status from bridge_payments
        where user_id = ${actor.userId}
          and purpose = ${STORY_CONCEPT_PAYMENT_PURPOSE}
          and idempotency_key = ${data.idempotencyKey}
        limit 1
      `;
      if (!winner[0]?.provider_order_id) {
        throw new Error("Story submission order is unavailable");
      }
      return {
        orderId: winner[0].provider_order_id,
        amountPaise: winner[0].amount_paise,
        currency: "INR",
        keyId,
        paymentRecordId: winner[0].id,
        alreadyCaptured: winner[0].status === "captured",
      };
    }

    await writeAudit({
      actorUserId: actor.userId,
      action: "story_concept.order_created",
      entityType: "bridge_payment",
      entityId: id,
      metadata: { amountPaise, baseAmountPaise, taxAmountPaise, taxRateBps: tax.rateBps, taxEvidenceRef: tax.evidenceRef },
    });

    return {
      orderId: rz.id,
      amountPaise,
      currency: "INR",
      keyId,
      paymentRecordId: id,
      alreadyCaptured: false,
    };
  });

/**
 * Verify checkout payment server-side and grant the credit. The Razorpay
 * webhook (payment.captured) reaches the same idempotent grant, so a
 * closed tab after paying still receives the credit.
 */
export const verifyStoryConceptPayment = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      orderId: z.string().min(4),
      paymentId: z.string().min(4),
      signature: z.string().min(8),
    }),
  )
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const { keySecret } = requireRazorpayKeys();
    const ok = verifyRazorpaySignature({
      secret: keySecret,
      body: paymentVerifyBody(data.orderId, data.paymentId),
      signature: data.signature,
    });
    if (!ok) throw new Error("Invalid payment signature");
    return grantFromCapturedPayment({
      orderId: data.orderId,
      paymentId: data.paymentId,
      actorUserId: actor.userId,
    });
  });

/**
 * Super Admin / curation staff: payment + credit + submission linkage for
 * support and refund decisions. Recording only — no auto-refund.
 */
export const listStoryConceptPayments = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    requireCurationStaff(actor);
    const sql = await getSql();
    try {
      const rows = await sql<{
        payment_id: string;
        user_id: string;
        display_name: string | null;
        email: string | null;
        amount_paise: number;
        currency: string;
        payment_status: string;
        provider_order_id: string | null;
        provider_payment_id: string | null;
        credit_id: string | null;
        credit_status: string | null;
        consumed_title_id: string | null;
        consumed_concept_id: string | null;
        title_name: string | null;
        created_at: string | Date;
      }>`
        select p.id as payment_id, p.user_id, bp.display_name, bp.email,
          p.amount_paise, p.currency, p.status as payment_status,
          p.provider_order_id, p.provider_payment_id,
          cr.id as credit_id, cr.status as credit_status,
          cr.consumed_title_id, cr.consumed_concept_id,
          t.name as title_name, p.created_at
        from bridge_payments p
        left join bridge_profiles bp on bp.user_id = p.user_id
        left join bridge_story_concept_credits cr on cr.payment_id = p.id
        left join bridge_titles t on t.id = cr.consumed_title_id
        where p.purpose = ${STORY_CONCEPT_PAYMENT_PURPOSE}
        order by p.created_at desc
        limit 100
      `;
      return {
        payments: rows.map((r) => ({
          paymentId: r.payment_id,
          userId: r.user_id,
          displayName: r.display_name,
          email: r.email,
          amountPaise: r.amount_paise,
          amountLabel: formatInrPaise(r.amount_paise),
          currency: r.currency,
          paymentStatus: r.payment_status,
          paymentState: storyConceptPaymentState({
            paymentStatus: r.payment_status,
            creditStatus: r.credit_status,
          }),
          providerOrderId: r.provider_order_id,
          providerPaymentId: r.provider_payment_id,
          creditId: r.credit_id,
          creditStatus: r.credit_status,
          consumedTitleId: r.consumed_title_id,
          consumedConceptId: r.consumed_concept_id,
          titleName: r.title_name,
          createdAt: asIso(r.created_at) ?? "",
        })),
      };
    } catch (err) {
      migrationHint(err);
    }
  });
