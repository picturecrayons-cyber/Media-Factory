import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";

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
};

export const listPaidPlanUsers = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ users: PaidPlanRow[]; tableReady: boolean }> => {
    await requireSuperAdmin(context.userId);
    const sql = await getSql();
    try {
      const rows = await sql<any>`
        select bp.user_id, bp.email, bp.display_name, bp.account_type,
               pp.plan_name, pp.amount_paise, pp.gst_paise, pp.paid_on::text as paid_on, pp.note
        from bridge_profiles bp
        left join bridge_paid_plans pp on pp.user_id = bp.user_id
        order by (pp.user_id is not null) desc, bp.display_name asc limit 200`;
      return { tableReady: true, users: rows.map((r: any) => ({
        userId: r.user_id, email: r.email, displayName: r.display_name, accountType: r.account_type,
        planName: r.plan_name ?? null,
        amountPaise: r.amount_paise == null ? null : Number(r.amount_paise),
        gstPaise: r.gst_paise == null ? null : Number(r.gst_paise),
        paidOn: r.paid_on ?? null, note: r.note ?? null })) };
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
});

export const markPaidPlan = createServerFn({ method: "POST" })
  .middleware([authMiddleware]).validator(markSchema)
  .handler(async ({ context, data }) => {
    const actor = await requireSuperAdmin(context.userId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const profiles = await tx<{ user_id: string; display_name: string }>`
        select user_id, display_name from bridge_profiles where lower(email) = ${data.email.toLowerCase()} limit 1`;
      if (!profiles[0]) throw new Error("No Bridge account with that email yet — ask the user to sign up first.");
      const target = profiles[0];
      await tx`
        insert into bridge_paid_plans (user_id, plan_name, amount_paise, gst_paise, paid_on, note, marked_by)
        values (${target.user_id}, ${data.planName}, ${Math.round(data.amountRupees * 100)},
                ${Math.round(data.gstRupees * 100)}, ${data.paidOn}::date, ${data.note || null}, ${actor.userId})
        on conflict (user_id) do update set plan_name = excluded.plan_name,
          amount_paise = excluded.amount_paise, gst_paise = excluded.gst_paise,
          paid_on = excluded.paid_on, note = excluded.note, marked_by = excluded.marked_by,
          updated_at = now()`;
      await writeAudit({ actorUserId: actor.userId, action: "paid_plan.marked",
        entityType: "bridge_profile", entityId: target.user_id,
        metadata: { email: data.email.toLowerCase(), amountRupees: data.amountRupees, gstRupees: data.gstRupees, paidOn: data.paidOn } }, tx);
      await tx`
        insert into bridge_notifications (event_key, recipient_user_id, category, title, message, target_path, source_type, source_id)
        values (${"paid-plan:" + target.user_id + ":" + data.paidOn}, ${target.user_id}, 'ACCOUNT',
          'Paid plan active', ${`Your ${data.planName} is marked paid (₹${data.amountRupees.toLocaleString("en-IN")} + GST ₹${data.gstRupees.toLocaleString("en-IN")}). Thank you.`},
          '/account', 'bridge_paid_plan', ${target.user_id})
        on conflict (event_key) do nothing`.catch(() => undefined);
      return { ok: true, displayName: target.display_name };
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
