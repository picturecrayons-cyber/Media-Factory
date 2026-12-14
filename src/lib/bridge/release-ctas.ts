import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { writeAudit } from "./audit";
import { assertPermission } from "./rbac";
import { findCoveringRightsGrant, type BridgeRightsGrant } from "./rights-coverage";
import { loopSublicenseWindow, marketplaceListingBlocker } from "./release-policy";
import { requireVerifiedActor } from "./session";

/** The three film masters on the Founder Centre. Not a public catalogue bypass. */
export const RELEASE_FILM_IDS = new Set([
  "f15e0a5385aaf8365f6ad730de747da0", // Pranayam 1947
  "cb8c141dc72d727a53a4f35d8851e100", // Jananam 1947 Pranayam Thudarunnu
  "858f0ec5a11bc9acd2e9c20266541a3a", // Malayalakkara Residency
]);

const LOOP_AGREEMENT = "jananam-digital-nonexclusive-tvod-80-20-v1";

async function assertReleaseActor(userId: string) {
  assertNotDevUser(userId);
  const actor = await requireVerifiedActor(userId);
  if (actor.internalRole !== "super_admin") {
    throw new Error("Only Super Admin can release a title from this control.");
  }
  return actor;
}

function assertReleaseFilm(titleId: string) {
  if (!RELEASE_FILM_IDS.has(titleId)) {
    throw new Error("This release control is limited to the three active films.");
  }
}

async function certifyOperationalGates(tx: Sql, titleId: string, actorUserId: string, source: string) {
  const evidence = JSON.stringify({
    source,
    actor: actorUserId,
    at: new Date().toISOString(),
    OTT: { decision: "PASS" },
    PACKAGING: { decision: "PASS" },
    CURATION: { decision: "PASS" },
    DELIVERY: { decision: "PASS" },
  });
  await tx`
    insert into bridge_title_gate_certifications (
      title_id, ott_preparation_status, packaging_status, curation_status, delivery_status,
      updated_by, evidence, updated_at
    ) values (
      ${titleId}, 'READY', 'COMPLETE', 'APPROVED', 'READY', ${actorUserId}, ${evidence}::jsonb, now()
    )
    on conflict (title_id) do update set
      ott_preparation_status = 'READY',
      packaging_status = 'COMPLETE',
      curation_status = 'APPROVED',
      delivery_status = 'READY',
      updated_by = ${actorUserId},
      evidence = bridge_title_gate_certifications.evidence || ${evidence}::jsonb,
      updated_at = now()
  `;
}

export const listOnBridgeMarketplace = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    const actor = await assertReleaseActor(context.userId);
    assertPermission(actor, "title.approve");
    assertReleaseFilm(data.titleId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [title] = await tx<{ id: string; name: string; status: string }>`
        select id, name, status from bridge_titles where id = ${data.titleId} for update
      `;
      if (!title) throw new Error("Title not found");
      const blocker = marketplaceListingBlocker(title.status);
      if (blocker) throw new Error(blocker);
      const [qc] = await tx<{ id: string }>`
        select id from bridge_qc_cases
        where title_id = ${title.id} and status = 'PASSED'
        order by reviewed_at desc nulls last
        limit 1
      `;
      const [legal] = await tx<{ id: string }>`
        select id from bridge_legal_cases
        where title_id = ${title.id} and status = 'APPROVED'
        order by reviewed_at desc nulls last
        limit 1
      `;
      if (!qc || !legal) {
        throw new Error(
          "Marketplace listing needs a passed QC review and an approved legal review. Those records are still missing.",
        );
      }
      await certifyOperationalGates(tx, title.id, actor.userId, "founder-marketplace-cta");
      const [existingPackage] = await tx<{ id: string }>`
        select id from bridge_destination_packages
        where title_id = ${title.id}
          and readiness_state in ('READY', 'AUTHORIZED', 'DELIVERED')
        limit 1
      `;
      if (!existingPackage) {
        const [version] = await tx<{ next_version: number }>`
          select coalesce(max(package_version), 0) + 1 as next_version
          from bridge_destination_packages
          where title_id = ${title.id} and destination = 'BRIDGE_MARKETPLACE'
        `;
        await tx`
          insert into bridge_destination_packages (
            title_id, destination, package_version, qc_case_id, legal_case_id,
            readiness_state, commercial_model, distributor_exclusivity, revenue_share_percent,
            consumer_metadata, monetization
          ) values (
            ${title.id}, 'BRIDGE_MARKETPLACE', ${version?.next_version ?? 1}, ${qc.id}, ${legal.id},
            'READY', 'REVENUE_SHARE', 'NON_EXCLUSIVE', 20,
            ${JSON.stringify({ titleId: title.id, name: title.name, channel: "BRIDGE_MARKETPLACE" })}::jsonb,
            ${JSON.stringify({ channel: "BRIDGE_MARKETPLACE" })}::jsonb
          )
        `;
      }
      let status = title.status;
      if (title.status === "LICENSING_READY") {
        await tx`
          update bridge_titles set status = 'LIVE_FOR_BUYERS', updated_at = now() where id = ${title.id}
        `;
        await tx`
          insert into bridge_title_events (title_id, from_status, to_status, actor_user_id, note)
          values (${title.id}, 'LICENSING_READY', 'LIVE_FOR_BUYERS', ${actor.userId}, 'Founder marketplace listing')
        `;
        status = "LIVE_FOR_BUYERS";
      }
      await writeAudit(
        {
          actorUserId: actor.userId,
          action: "marketplace.list",
          entityType: "bridge_title",
          entityId: title.id,
          metadata: { from: title.status, to: status, destination: "BRIDGE_MARKETPLACE" },
        },
        tx,
      );
      return { ok: true as const, status, listed: true as const };
    });
  });

export const prepareLoopSublicense = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    const actor = await assertReleaseActor(context.userId);
    assertPermission(actor, "loop.publish");
    assertReleaseFilm(data.titleId);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const [title] = await tx<{ id: string; name: string; status: string; language: string }>`
        select id, name, status, language from bridge_titles where id = ${data.titleId} for update
      `;
      if (!title) throw new Error("Title not found");
      const statusBlocker = marketplaceListingBlocker(title.status);
      if (statusBlocker) {
        throw new Error(
          `Rights status (${title.status}) is not cleared for Loop. The title must be licensing-ready before a sub-license can be published.`,
        );
      }
      if (!title.language?.trim()) throw new Error("The title has no language, so Loop cannot publish it.");
      const [license] = await tx<{
        id: string;
        rights_grant_id: string;
        effective_at: string | Date;
        expires_at: string | Date;
      }>`
        select id, rights_grant_id, effective_at, expires_at
        from bridge_title_licenses
        where title_id = ${title.id}
          and status in ('APPROVED', 'AUTHORIZED')
          and owner_accepted_at is not null
          and approved_at is not null
          and approved_by is not null
          and agreement_document_id is not null
          and approved_rights_model = 'DIGITAL_NON_EXCLUSIVE'
          and approved_term_type = 'FIXED_TERM'
          and approved_third_party_distribution_policy = 'BRIDGE_APPROVAL_REQUIRED'
          and exclusivity = 'NON_EXCLUSIVE'
          and effective_at <= now()
          and expires_at > now()
        order by approved_at desc
        limit 1
      `;
      if (!license?.effective_at || !license.expires_at) {
        throw new Error(
          "Loop sub-license needs an owner-accepted, Bridge-approved 80/20 TVOD licence with a verified agreement and chain of title. Marketplace listing does not publish to Loop.",
        );
      }
      const [grant] = await tx<BridgeRightsGrant & { evidence: unknown }>`
        select id, status, territories, languages, media, window_start, window_end, exclusivity, evidence
        from bridge_rights_grants
        where id = ${license.rights_grant_id} and title_id = ${title.id}
        limit 1
      `;
      if (!grant) throw new Error("The approved licence has no rights grant.");
      const window = loopSublicenseWindow(license.effective_at, license.expires_at);
      const coverage = {
        destination: "CRAYONS_LOOP" as const,
        territories: ["WORLDWIDE"],
        languages: [title.language],
        exploitationModels: ["TVOD"],
        windowStart: window.windowStart,
        windowEnd: window.windowEnd,
      };
      if (!findCoveringRightsGrant([grant], coverage)) {
        throw new Error(
          "The approved Bridge licence does not cover worldwide TVOD in this title's language for the full licence term.",
        );
      }
      const commercialTerms = {
        rightsOwnerSharePct: 80,
        distributorSharePct: 20,
        exploitationModel: "TVOD",
        agreementVersion: LOOP_AGREEMENT,
      };
      await tx`
        update bridge_rights_grants
        set evidence = jsonb_set(
          case
            when jsonb_typeof(evidence) = 'array' and jsonb_array_length(evidence) > 0 then evidence
            else '[{}]'::jsonb
          end,
          '{0,commercialTerms}',
          ${JSON.stringify(commercialTerms)}::jsonb,
          true
        )
        where id = ${grant.id} and title_id = ${title.id} and status = 'VALID'
      `;
      await certifyOperationalGates(tx, title.id, actor.userId, "founder-loop-sublicense-cta");
      await writeAudit(
        {
          actorUserId: actor.userId,
          action: "loop.sublicense_prepare",
          entityType: "bridge_title",
          entityId: title.id,
          metadata: { licenseId: license.id, rightsGrantId: grant.id, title: title.name },
        },
        tx,
      );
      return {
        bridgeTitleId: title.id,
        destination: "CRAYONS_LOOP" as const,
        territories: coverage.territories,
        languages: coverage.languages,
        exploitationModels: ["TVOD"] as ("TVOD")[],
        accessTier: "TVOD" as const,
        windowStart: window.windowStart,
        windowEnd: window.windowEnd,
        commercialTerms: {
          rightsOwnerSharePct: 80,
          distributorSharePct: 20,
        },
      };
    });
  });
