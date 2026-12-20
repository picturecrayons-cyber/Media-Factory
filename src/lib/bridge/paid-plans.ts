import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";
import { validateOfflinePayment, paidPlanConflict } from "./users-access-safeguards";

// Founder-recorded paid plan (e.g. paid offline ₹50,000 + GST for a Bridge
// dashboard). This records the fact; it never creates a fake gateway payment.

async function requireSuperAdmin(userId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (actor.internalRole !== "super_admin") throw new Error("Super Admin access required");
  return actor;
}

export type PaidPlanRow = {
  userId: string; email: string; displayName: string; accountType: string;
  planName: string | null; amountPaise: number | null; gstPaise: number | null;
  paidOn: string | null; note: string | null;
  paymentReference: string | null; paymentSource: string | null;
};

export const listPaidPlanUsers = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ users: PaidPlanRow[]; tableReady: boolean }> => {
    await requireSuperAdmin(context.userId);
    const sql = await getSql();
    try {
      const rows = await sql<any>`
        select bp.user_id, bp.email, bp.display_name, bp.account_type,
               pp.plan_name, pp.amount_paise, pp.gst_paise, pp.paid_on::text as paid_on, pp.note, pp.payment_reference, pp.payment_source
        from bridge_profiles bp
        left join bridge_paid_plans pp on pp.user_id = bp.user_id
        order by (pp.user_id is not null) desc, bp.display_name asc limit 200`;
      return { tableReady: true, users: rows.map((r: any) => ({
        userId: r.user_id, email: r.email, displayName: r.display_name, accountType: r.account_type,
        planName: r.plan_name ?? null,
        amountPaise: r.amount_paise == null ? null : Number(r.amount_paise),
        gstPaise: r.gst_paise == null ? null : Number(r.gst_paise),
        paidOn: r.paid_on ?? null, note: r.note ?? null, paymentReference: r.payment_reference ?? null, paymentSource: r.payment_source ?? null })) };
    } catch {
      return { tableReady: false, users: [] };
    }
  });

const markSchema = z.object({
  email: z.string().trim().email().max(254),
  planName: z.string().trim().min(2).max(80).default("Bridge paid plan"),
  amountRupees: z.number().min(0).max(10000000),
  gstRupees: z.number().min(0).max(10000000),
  paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string().trim().max(500).optional().default(""),
  paymentReference: z.string().trim().min(4).max(80),
  evidenceConfirmed: z.literal(true),
  confirmReplace: z.boolean().optional().default(false),
});

export const markPaidPlan = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(markSchema)
  .handler(async ({ context, data }) => {
    const actor = await requireSuperAdmin(context.userId);
    const invalid = validateOfflinePayment(data);
    if (invalid) throw new Error(invalid);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const profiles = await tx<{ user_id: string; display_name: string }>`
        select user_id, display_name from bridge_profiles where lower(email) = ${data.email.toLowerCase()} limit 1`;
      if (!profiles[0]) throw new Error("No Bridge account with that email yet — ask the user to sign up first.");
      const target = profiles[0];
      const existingRows = await tx<any>`
        select plan_name, amount_paise, gst_paise, paid_on::text as paid_on, payment_reference
        from bridge_paid_plans where user_id = ${target.user_id} limit 1`;
      const existing = existingRows[0] ? {
        planName: existingRows[0].plan_name, amountPaise: Number(existingRows[0].amount_paise),
        gstPaise: Number(existingRows[0].gst_paise), paidOn: existingRows[0].paid_on,
        paymentReference: existingRows[0].payment_reference ?? null } : null;
      const conflict = paidPlanConflict(existing, data.paymentReference, data.confirmReplace);
      if (conflict) throw new Error(conflict);
      const refOwner = await tx<{ user_id: string }>`
        select user_id from bridge_paid_plans where payment_reference = ${data.paymentReference} limit 1`;
      if (refOwner[0] && refOwner[0].user_id !== target.user_id)
        throw new Error("This payment reference is already recorded for a different user. Check the reference before marking.");
      // A replaced record frees its old reference in the table; the audit
      // history still proves that payment was recorded once — never reuse it.
      const priorRef = await tx<{ id: string }>`
        select id from bridge_audit_logs
        where action in ('paid_plan.marked', 'paid_plan.replaced')
          and (metadata->>'paymentReference' = ${data.paymentReference}
               or metadata->'before'->>'paymentReference' = ${data.paymentReference})
        limit 1`.catch(() => []);
      if (priorRef[0] && existing?.paymentReference !== data.paymentReference)
        throw new Error("This payment reference was already recorded before (see audit history). Duplicate not recorded again.");
      await tx`
        insert into bridge_paid_plans (user_id, plan_name, amount_paise, gst_paise, paid_on, note, marked_by, payment_reference, payment_source)
        values (${target.user_id}, ${data.planName}, ${Math.round(data.amountRupees * 100)},
                ${Math.round(data.gstRupees * 100)}, ${data.paidOn}::date, ${data.note || null}, ${actor.userId},
                ${data.paymentReference}, 'offline')
        on conflict (user_id) do update set plan_name = excluded.plan_name,
          amount_paise = excluded.amount_paise, gst_paise = excluded.gst_paise,
          paid_on = excluded.paid_on, note = excluded.note, marked_by = excluded.marked_by,
          payment_reference = excluded.payment_reference, payment_source = excluded.payment_source,
          updated_at = now()`;
      await writeAudit({ actorUserId: actor.userId, action: existing ? "paid_plan.replaced" : "paid_plan.marked",
        entityType: "bridge_profile", entityId: target.user_id,
        metadata: { email: data.email.toLowerCase(), source: "offline", paymentReference: data.paymentReference,
          evidenceConfirmed: true, actorRole: actor.internalRole,
          before: existing, after: { planName: data.planName, amountRupees: data.amountRupees,
            gstRupees: data.gstRupees, paidOn: data.paidOn } } }, tx);
      // Notification only after the record above persisted in this transaction.
      await tx`
        insert into bridge_notifications (event_key, recipient_user_id, category, title, message, target_path, source_type, source_id)
        values (${"paid-plan:" + target.user_id + ":" + data.paymentReference}, ${target.user_id}, 'ACCOUNT',
          'Paid plan active', ${`Your ${data.planName} is marked paid (₹${data.amountRupees.toLocaleString("en-IN")} + GST ₹${data.gstRupees.toLocaleString("en-IN")}). Thank you.`},
          '/account', 'bridge_paid_plan', ${target.user_id})
        on conflict (event_key) do nothing`.catch(() => undefined);
      return { ok: true, displayName: target.display_name, replaced: Boolean(existing) };
    });
  });

export const getMyPaidPlan = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    try {
      const rows = await sql<any>`
        select plan_name, amount_paise, gst_paise, paid_on::text as paid_on
        from bridge_paid_plans where user_id = ${actor.userId} limit 1`;
      if (!rows[0]) return { paid: null };
      return { paid: { planName: rows[0].plan_name, amountPaise: Number(rows[0].amount_paise),
        gstPaise: Number(rows[0].gst_paise), paidOn: rows[0].paid_on } };
    } catch { return { paid: null }; }
  });
