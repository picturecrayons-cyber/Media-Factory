import { createHash } from "node:crypto";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { writeAudit } from "./audit";
import { canClaimOwnerLegalPackage, canResubmitOwnerLegalPackage, canReviewOwnerLegalPackage, ownerLegalDecisionStatus } from "./owner-legal-package-policy";

const legalPackageSchema = z.object({
  claimant: z.object({
    legalName: z.string().min(2).max(200),
    email: z.string().email().max(254),
    phone: z.string().min(7).max(30),
    banner: z.string().max(200).optional(),
    capacity: z.enum(["COPYRIGHT_OWNER","PRODUCER","AUTHORIZED_REPRESENTATIVE","HEIR_OR_SUCCESSOR","DISTRIBUTOR"]),
    capacityDetails: z.string().min(10).max(2000),
  }),
  producerAgreement: z.object({
    templateVersion: z.string().min(1).max(40),
    agreementDate: z.string().min(1).max(40),
    parties: z.array(z.string().min(2).max(200)).min(1).max(20),
    commercialTerms: z.string().min(10).max(5000),
    signatoryName: z.string().min(2).max(200),
    signatoryCapacity: z.string().min(3).max(200),
    agreementReference: z.string().max(500).optional(),
  }),
  chainOfTitle: z.object({
    origin: z.string().min(10).max(5000),
    predecessors: z.array(z.object({
      party: z.string().min(2).max(200),
      relationship: z.string().min(2).max(200),
      instrument: z.string().max(500).optional(),
      effectiveDate: z.string().max(40).optional(),
      notes: z.string().max(2000).optional(),
    })).max(100),
    disputesOrEncumbrances: z.string().min(3).max(5000),
  }),
  rights: z.object({
    rightsBasis: z.enum(["OWNER","EXCLUSIVE_LICENSEE","AUTHORIZED_DISTRIBUTOR","PRODUCER_AUTHORITY","OTHER"]),
    rightsTypes: z.array(z.string().min(2).max(100)).min(1).max(40),
    platforms: z.array(z.string().min(2).max(100)).min(1).max(40),
    territories: z.array(z.string().min(2).max(100)).min(1).max(250),
    languages: z.array(z.string().min(2).max(80)).min(1).max(30),
    windowStart: z.string().min(1).max(40),
    windowEnd: z.string().min(1).max(40),
    exclusivity: z.enum(["EXCLUSIVE","NON_EXCLUSIVE","UNKNOWN"]),
    holdbacks: z.array(z.string().min(2).max(500)).max(100),
    restrictions: z.string().min(3).max(5000),
    sublicensing: z.enum(["ALLOWED","NOT_ALLOWED","UNKNOWN"]),
  }),
  metadataConfirmation: z.object({
    titleName: z.string().min(1).max(200),
    releaseYear: z.number().int().min(1895).max(2100),
    language: z.string().min(2).max(80),
    runtimeMinutes: z.number().int().min(1).max(1000),
    creditsConfirmed: z.boolean(),
    assetsConfirmed: z.boolean(),
    corrections: z.string().max(5000),
  }),
});

const consentVersion = "owner-legal-consent-v1";
const consentText = "I confirm that the information and evidence I submit is accurate to the best of my knowledge, that I am acting in the stated legal capacity, and that Bridge may process this package for independent legal review. I understand that this declaration and generated agreement are not, by themselves, proof of copyright ownership or a grant of rights.";

async function requireClaimantClaim(titleId: string, actor: Awaited<ReturnType<typeof requireVerifiedActor>>, tx?: Awaited<ReturnType<typeof getSql>>) {
  if (!canClaimOwnerLegalPackage({
    accountType: actor.accountType,
    internalRole: actor.internalRole,
    actorUserId: actor.userId,
    claimantUserId: actor.userId,
    claimantOrganizationId: actor.organizationId ?? null,
  })) throw new Error("Verified claimant Creator account required");
  const sql = tx ?? await getSql();
  const rows = await sql<{
    id: string; title_id: string; owner_user_id: string; owner_organization_id: string | null; submission_status: string;
    details: Record<string, unknown> | null;
  }>`
    select id,title_id,owner_user_id,submission_status,details
    from bridge_title_owner_submissions
    where title_id = ${titleId} and owner_user_id = ${actor.userId}
      and owner_organization_id is null
      and details->>'mapping_type'='creator_workspace_ownership_claim'
    order by package_version desc limit 1
  `;
  const claim = rows[0];
  if (!claim || !["DRAFT","NEEDS_CORRECTION"].includes(claim.submission_status) ||
      !canClaimOwnerLegalPackage({
        accountType: actor.accountType,
        internalRole: actor.internalRole,
        actorUserId: actor.userId,
        claimantUserId: claim.owner_user_id,
        claimantOrganizationId: null,
      })) {
    throw new Error("No eligible title-scoped ownership claim exists for this Creator");
  }
  return claim;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export const getMyOwnerLegalClaim = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || actor.accountType !== "independent_creator") return { eligible: false };
    const sql = await getSql();
    const rows = await sql<{ id: string; submission_status: string; details: Record<string, unknown> | null; legal_status: string | null }>`
      select s.id,s.submission_status,s.details,(
        select e.to_status from bridge_owner_legal_packages p
        join bridge_owner_legal_events e on e.legal_package_id=p.id
        where p.claim_submission_id=s.id order by p.package_version desc,e.created_at desc,e.id desc limit 1
      ) as legal_status
      from bridge_title_owner_submissions s
      where s.title_id=${data.titleId} and s.owner_user_id=${actor.userId}
        and s.owner_organization_id is null
        and s.submission_status in ('DRAFT','NEEDS_CORRECTION')
        and s.details->>'mapping_type'='creator_workspace_ownership_claim'
      order by s.package_version desc limit 1
    `;
    const legalStatus = rows[0]?.legal_status ?? null;
    return {
      eligible: Boolean(rows[0]) && !["LEGAL_REVIEW_PENDING","LEGAL_APPROVED","LEGAL_REJECTED"].includes(legalStatus ?? ""),
      claimId: rows[0]?.id ?? null,
      claimStatus: legalStatus ?? rows[0]?.submission_status ?? null,
    };
  });

export const getOwnerLegalPackageDraft = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const claim = await requireClaimantClaim(data.titleId, actor, sql);
    const rows = await sql<{ package_data: Record<string, unknown>; draft_version: number }>`
      select package_data,draft_version from bridge_owner_legal_drafts
      where claim_submission_id=${claim.id} and claimant_user_id=${actor.userId}
      limit 1
    `;
    return { draft: rows[0]?.package_data ?? {}, draftVersion: rows[0]?.draft_version ?? 0 };
  });

/** Claimant may edit only the draft tied to their own existing title-scoped claim. */
export const saveOwnerLegalPackageDraft = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8), packageData: z.record(z.unknown()) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    await sql.transaction(async (tx) => {
      const claim = await requireClaimantClaim(data.titleId, actor, tx);
      const latest = await tx<{ status: string | null }>`
        select to_status as status from bridge_owner_legal_events
        where legal_package_id in (
          select id from bridge_owner_legal_packages where claim_submission_id = ${claim.id}
        ) order by created_at desc,id desc limit 1
      `;
      if (latest[0]?.status === "LEGAL_REVIEW_PENDING" || latest[0]?.status === "LEGAL_APPROVED" || latest[0]?.status === "LEGAL_REJECTED") {
        throw new Error("A submitted legal package is locked; wait for Legal review or create a correction version when requested");
      }
      await tx`
        insert into bridge_owner_legal_drafts
          (id,claim_submission_id,title_id,claimant_user_id,draft_version,package_data,updated_by,updated_at)
        values (md5(random()::text || clock_timestamp()::text),${claim.id},${data.titleId},
          ${actor.userId},1,${JSON.stringify(data.packageData)}::jsonb,${actor.userId},now())
        on conflict (claim_submission_id) do update set
          draft_version = bridge_owner_legal_drafts.draft_version + 1,
          package_data = bridge_owner_legal_drafts.package_data || excluded.package_data,
          updated_by = excluded.updated_by, updated_at = now()
        where bridge_owner_legal_drafts.claimant_user_id = excluded.claimant_user_id
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "title.owner_legal_package_draft_saved",
        entityType: "bridge_title",
        entityId: data.titleId,
        metadata: { claimSubmissionId: claim.id },
      }, tx);
    });
    return { saved: true as const, status: "DRAFT" as const };
  });

/** Submit a signed, version-bound package. This does not mutate canonical title ownership or rights. */
export const submitOwnerLegalPackage = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8),
    packageData: legalPackageSchema,
    signerName: z.string().min(2).max(200),
    signerCapacity: z.string().min(3).max(200),
    consentAccepted: z.literal(true),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (data.packageData.claimant.email.toLowerCase() !== actor.email.toLowerCase()) {
      throw new Error("Claimant contact email must match the authenticated, verified Creator account");
    }
    if (data.signerName.trim() !== data.packageData.producerAgreement.signatoryName.trim() ||
        data.signerCapacity.trim() !== data.packageData.producerAgreement.signatoryCapacity.trim()) {
      throw new Error("Final signer identity and capacity must match the generated agreement signatory");
    }
    const windowStart = new Date(data.packageData.rights.windowStart);
    const windowEnd = new Date(data.packageData.rights.windowEnd);
    if (!Number.isFinite(windowStart.getTime()) || !Number.isFinite(windowEnd.getTime()) || windowEnd <= windowStart) {
      throw new Error("Rights window must contain valid dates and end after it starts");
    }
    const sql = await getSql();
    const submitted = await sql.transaction(async (tx) => {
      const claim = await requireClaimantClaim(data.titleId, actor, tx);
      const titleRows = await tx<{ id: string; name: string; status: string; owner_user_id: string; owner_account_type: string; owner_organization_id: string | null }>`
        select id,name,status,owner_user_id,owner_account_type,owner_organization_id
        from bridge_titles where id = ${data.titleId} for update
      `;
      const title = titleRows[0];
      if (!title) throw new Error("Title not found");
      const latest = await tx<{ id: string; package_version: number; status: string | null }>`
        select p.id,p.package_version,e.to_status as status
        from bridge_owner_legal_packages p
        left join lateral (
          select to_status from bridge_owner_legal_events
          where legal_package_id=p.id order by created_at desc,id desc limit 1
        ) e on true
        where p.claim_submission_id=${claim.id}
        order by p.package_version desc limit 1
      `;
      const prior = latest[0];
      if (!canResubmitOwnerLegalPackage(prior?.status ?? null)) {
        throw new Error("A legal package is already pending or decided; only a correction-requested package can be resubmitted");
      }
      const version = (prior?.package_version ?? 0) + 1;
      const signedAt = new Date().toISOString();
      const evidenceRows = await tx<{
        document_id: string; evidence_type: string; file_name: string;
        document_type: string; content_type: string; byte_size: number | null;
        status: string; created_at: string | Date;
      }>`
        select l.document_id,l.evidence_type,d.file_name,d.document_type,d.content_type,
          d.byte_size,d.status,l.created_at
        from bridge_title_document_links l
        join bridge_creator_documents d on d.id=l.document_id
        where l.title_id=${title.id}
        order by l.created_at asc,l.document_id asc
      `;
      const packageSnapshot = {
        schemaVersion: 1,
        title: { id: title.id, statusAtSubmission: title.status },
        canonicalOwnerAtSubmission: {
          userId: title.owner_user_id,
          accountType: title.owner_account_type,
          organizationId: title.owner_organization_id,
        },
        claim: { id: claim.id, claimantUserId: actor.userId, claimDetails: claim.details ?? {} },
        declaration: data.packageData,
        generatedAgreement: {
          templateVersion: data.packageData.producerAgreement.templateVersion,
          documentVersion: version,
          text: [
            "CRAYONS BRIDGE — PRODUCER / RIGHTS AUTHORITY DECLARATION",
            `Title: ${title.name}`,
            `Agreement date: ${data.packageData.producerAgreement.agreementDate}`,
            `Parties: ${data.packageData.producerAgreement.parties.join("; ")}`,
            `Claimant: ${data.packageData.claimant.legalName} (${data.packageData.claimant.capacity})`,
            `Signatory: ${data.packageData.producerAgreement.signatoryName} — ${data.packageData.producerAgreement.signatoryCapacity}`,
            `Rights basis: ${data.packageData.rights.rightsBasis}`,
            `Rights: ${data.packageData.rights.rightsTypes.join(", ")}`,
            `Platforms: ${data.packageData.rights.platforms.join(", ")}`,
            `Territories: ${data.packageData.rights.territories.join(", ")}`,
            `Window: ${data.packageData.rights.windowStart} to ${data.packageData.rights.windowEnd}`,
            `Exclusivity: ${data.packageData.rights.exclusivity}`,
            `Commercial terms: ${data.packageData.producerAgreement.commercialTerms}`,
            `Restrictions: ${data.packageData.rights.restrictions}`,
            "This is a claimant-supplied structured declaration for independent Legal review. It is not proof of copyright ownership, a legal opinion, or an executed rights grant.",
          ].join("\n"),
        },
        evidence: evidenceRows.map((item) => ({
          documentId: item.document_id, evidenceType: item.evidence_type,
          fileName: item.file_name, documentType: item.document_type,
          contentType: item.content_type, byteSize: item.byte_size,
          status: item.status, linkedAt: item.created_at,
        })),
        signature: {
          signerUserId: actor.userId,
          signerEmail: actor.email,
          signerName: data.signerName,
          signerCapacity: data.signerCapacity,
          consentVersion,
          consentText,
          consentAccepted: true,
          signedAt,
        },
      };
      const digest = createHash("sha256").update(canonicalJson(packageSnapshot)).digest("hex");
      const packageId = createHash("sha256").update(`${claim.id}:${version}:${digest}`).digest("hex").slice(0,32);
      await tx`
        insert into bridge_owner_legal_packages
          (id,claim_submission_id,title_id,claimant_user_id,package_version,package_snapshot,package_sha256,submitted_by,submitted_at)
        values (${packageId},${claim.id},${title.id},${actor.userId},${version},
          ${JSON.stringify(packageSnapshot)}::jsonb,${digest},${actor.userId},${signedAt})
      `;
      await tx`
        insert into bridge_owner_legal_events
          (legal_package_id,title_id,package_version,action,from_status,to_status,actor_user_id)
        values (${packageId},${title.id},${version},'SUBMITTED',
          ${prior?.status ?? "DRAFT"},'LEGAL_REVIEW_PENDING',${actor.userId})
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: "title.owner_legal_package_submitted",
        entityType: "bridge_title",
        entityId: title.id,
        metadata: { legalPackageId: packageId, packageVersion: version, packageSha256: digest },
      }, tx);
      return { packageId, version, digest, titleStatus: title.status };
    });
    return { submitted: true as const, status: "LEGAL_REVIEW_PENDING" as const, ...submitted };
  });

/** Confidential Legal queue; never exposed to general Admin, QC, Finance, Buyer or Investor. */
export const listOwnerLegalReviewQueue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "legal_reviewer") throw new Error("Independent Legal Reviewer access required");
    const sql = await getSql();
    const rows = await sql<{
      package_id: string; title_id: string; title_name: string; claimant_user_id: string;
      claimant_name: string; claimant_email: string; package_version: number;
      package_sha256: string; submitted_at: string | Date; submitter_user_id: string;
    }>`
      select p.id as package_id,p.title_id,t.name as title_name,p.claimant_user_id,
        bp.display_name as claimant_name,bp.email as claimant_email,p.package_version,
        p.package_sha256,p.submitted_at,e.actor_user_id as submitter_user_id
      from bridge_owner_legal_packages p
      join bridge_titles t on t.id=p.title_id
      join bridge_profiles bp on bp.user_id=p.claimant_user_id
      join lateral (
        select * from bridge_owner_legal_events
        where legal_package_id=p.id order by created_at desc,id desc limit 1
      ) e on true
      where e.to_status='LEGAL_REVIEW_PENDING'
      order by p.submitted_at asc limit 200
    `;
    return { packages: rows };
  });

export const getOwnerLegalPackageForReview = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ packageId: z.string().min(16) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "legal_reviewer") throw new Error("Independent Legal Reviewer access required");
    const sql = await getSql();
    const rows = await sql<{
      id: string; title_id: string; claimant_user_id: string; package_version: number;
      package_snapshot: JsonValue; package_sha256: string; submitted_by: string; submitted_at: string | Date;
    }>`
      select p.id,p.title_id,p.claimant_user_id,p.package_version,p.package_snapshot,p.package_sha256,p.submitted_by,p.submitted_at
      from bridge_owner_legal_packages p
      join lateral (
        select to_status from bridge_owner_legal_events
        where legal_package_id=p.id order by created_at desc,id desc limit 1
      ) e on true
      where p.id=${data.packageId} and e.to_status='LEGAL_REVIEW_PENDING'
      limit 1
    `;
    const pkg = rows[0];
    if (!pkg) throw new Error("Pending legal package not found");
    if (!canReviewOwnerLegalPackage({ internalRole: actor.internalRole, actorUserId: actor.userId, claimantUserId: pkg.claimant_user_id, submittedBy: pkg.submitted_by })) {
      throw new Error("Independent Legal review is required; self-review is prohibited");
    }
    const calculatedDigest = createHash("sha256").update(canonicalJson(pkg.package_snapshot)).digest("hex");
    if (calculatedDigest !== pkg.package_sha256) throw new Error("Legal package integrity check failed; do not decide this package");
    return { package: pkg };
  });

export const decideOwnerLegalPackage = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    packageId: z.string().min(16),
    decision: z.enum(["APPROVE","REQUEST_CORRECTIONS","REJECT"]),
    reason: z.string().max(4000).optional(),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "legal_reviewer") throw new Error("Independent Legal Reviewer access required");
    const reason = data.reason?.trim() ?? "";
    if (data.decision !== "APPROVE" && reason.length < 5) throw new Error("A reason is required for this Legal decision");
    const sql = await getSql();
    const result = await sql.transaction(async (tx) => {
      const rows = await tx<{
        id: string; title_id: string; claimant_user_id: string; submitted_by: string;
        package_version: number; package_snapshot: JsonValue; package_sha256: string;
      }>`
        select id,title_id,claimant_user_id,submitted_by,package_version,package_snapshot,package_sha256
        from bridge_owner_legal_packages where id=${data.packageId} for update
      `;
      const pkg = rows[0];
      if (!pkg) throw new Error("Legal package not found");
      const calculatedDigest = createHash("sha256").update(canonicalJson(pkg.package_snapshot)).digest("hex");
      if (calculatedDigest !== pkg.package_sha256) throw new Error("Legal package integrity check failed; decision blocked");
      if (!canReviewOwnerLegalPackage({ internalRole: actor.internalRole, actorUserId: actor.userId, claimantUserId: pkg.claimant_user_id, submittedBy: pkg.submitted_by })) {
        throw new Error("Independent Legal review is required; self-review is prohibited");
      }
      const events = await tx<{ to_status: string }>`
        select to_status from bridge_owner_legal_events
        where legal_package_id=${pkg.id} order by created_at desc,id desc limit 1
      `;
      if (events[0]?.to_status !== "LEGAL_REVIEW_PENDING") throw new Error("Only a pending legal package can be decided");
      const next = ownerLegalDecisionStatus(data.decision);
      await tx`
        insert into bridge_owner_legal_events
          (legal_package_id,title_id,package_version,action,from_status,to_status,actor_user_id,reason)
        values (${pkg.id},${pkg.title_id},${pkg.package_version},${data.decision},
          'LEGAL_REVIEW_PENDING',${next},${actor.userId},${reason || null})
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: `title.owner_legal_package_${data.decision.toLowerCase()}`,
        entityType: "bridge_title",
        entityId: pkg.title_id,
        metadata: { legalPackageId: pkg.id, packageVersion: pkg.package_version, decision: data.decision, reason: reason || null },
      }, tx);
      return { status: next, titleId: pkg.title_id, packageVersion: pkg.package_version };
    });
    // Legal approval is only a legal evidence decision. It does not reassign canonical ownership,
    // create a rights grant, approve QC, license, publish, or authorize playback.
    return { decided: true as const, ...result };
  });
