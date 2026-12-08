import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { assertPermission } from "./rbac";
import { writeAudit } from "./audit";

const verificationStatus = z.enum(["UNVERIFIED", "RESEARCHING", "VERIFIED", "REJECTED"]);
const prospectStatus = z.enum(["IMPORTED", "RESEARCHING", "CONTACTED", "APPLIED", "ACTIVE", "INACTIVE", "REJECTED"]);

export const listFounderBuyerProspects = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "marketplace.read");
    const sql = await getSql();
    const rows = await sql<{
      id: string; name: string; source_name: string; official_website: string | null;
      headquarters_country: string | null; buyer_type: string | null; territories: string[];
      preferred_languages: string[]; licensing_models: string[]; public_contact_email: string | null;
      public_contact_url: string | null; verification_status: string; prospect_status: string;
      verification_notes: string | null; source_verified_at: string | Date | null;
      imported_at: string | Date;
    }>`
      select id::text, name, source_name, official_website, headquarters_country, buyer_type,
        territories, preferred_languages, licensing_models, public_contact_email, public_contact_url,
        verification_status, prospect_status, verification_notes, source_verified_at, imported_at
      from bridge_buyer_prospects
      order by case verification_status when 'UNVERIFIED' then 0 when 'RESEARCHING' then 1 else 2 end,
        name
      limit 1000
    `;
    return { prospects: rows };
  });

export const updateFounderBuyerProspect = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    id: z.string().uuid(),
    verificationStatus,
    prospectStatus,
    notes: z.string().trim().min(8).max(2000),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "marketplace.manage");
    if (actor.internalRole !== "super_admin") throw new Error("Founder Super Admin required");

    const db = await getSql();
    return db.transaction(async (tx) => {
      const [prospect] = await tx<{ id: string; name: string; official_website: string | null; public_contact_email: string | null; public_contact_url: string | null; verification_status: string; prospect_status: string }>`
        select id::text, name, official_website, public_contact_email, public_contact_url,
          verification_status, prospect_status
        from bridge_buyer_prospects where id=${data.id}::uuid for update
      `;
      if (!prospect) throw new Error("Buyer prospect not found");
      if (data.verificationStatus === "VERIFIED" &&
          !prospect.official_website && !prospect.public_contact_email && !prospect.public_contact_url) {
        throw new Error("A public source or contact reference is required before verification");
      }
      if (data.prospectStatus === "ACTIVE" && data.verificationStatus !== "VERIFIED") {
        throw new Error("A buyer prospect must be VERIFIED before becoming ACTIVE");
      }
      if (data.verificationStatus === "REJECTED" && data.prospectStatus !== "REJECTED" && data.prospectStatus !== "INACTIVE") {
        throw new Error("A rejected prospect cannot remain active");
      }
      await tx`
        update bridge_buyer_prospects
        set verification_status=${data.verificationStatus},
          prospect_status=${data.prospectStatus},
          verification_notes=${data.notes},
          source_verified_at=case when ${data.verificationStatus}='VERIFIED' then now() else source_verified_at end,
          updated_at=now()
        where id=${data.id}::uuid
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "marketplace.buyer_prospect_updated",
        entityType: "bridge_buyer_prospect",
        entityId: data.id,
        metadata: { name: prospect.name, fromVerification: prospect.verification_status, toVerification: data.verificationStatus, fromStatus: prospect.prospect_status, toStatus: data.prospectStatus, notes: data.notes },
      }, tx);
      return { ok: true, verificationStatus: data.verificationStatus, prospectStatus: data.prospectStatus };
    });
  });
