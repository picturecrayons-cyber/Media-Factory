import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { createHash, randomBytes } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor, type BridgeActor } from "./session";
import { bridgeEnv } from "./env";
import { bridgeInvitationUrl } from "./origin";
import {
  INVITE_ROLES,
  accountTypeForInviteRole,
  canManageInvites,
  channelForInviteRole,
  inviteRoleLabel,
  inviteStatus,
  loopInviteEligibility,
  mappedTitleBadge,
  mappingEligibility,
  validateLoopInvite,
  type InviteRole,
} from "./invite-mapping-logic";

/**
 * Super Admin one-click control (Abijith, 2026-12-19): clickable buttons
 * for invitations and buyer/investor title mapping. One click and the
 * backend does email, in-app notification, access and audit. Genuine
 * human decisions stay human: who is invited, which titles map to whom,
 * owner licence acceptance, legal approval, any comp preview.
 *
 * Compatible with the submission-to-channels flow: when its tables
 * exist, mapping also lists the title on that private channel and an
 * accepted buyer/investor invite approves channel access. Until then
 * this layer works standalone and fails closed (available: false)
 * before its own migration is applied.
 */

function isMissingSchema(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /bridge_(role_invites|title_audience_maps|loop_viewer_invites)/.test(message)
    && /(does not exist|relation|undefined_table|42P01)/i.test(message);
}

function assertSuperAdmin(actor: BridgeActor) {
  if (!canManageInvites(actor.internalRole, actor.emailVerified)) {
    throw new Error("Super Admin required");
  }
}

function tokenPair() {
  const token = randomBytes(32).toString("hex");
  return { token, hash: createHash("sha256").update(token).digest("hex") };
}

async function mailBestEffort(to: string, subject: string, text: string): Promise<string | null> {
  try {
    const { sendBridgeMail } = await import("./mail.server");
    const escaped = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    await sendBridgeMail({ to, subject, text, html: `<p>${escaped.replaceAll("\n", "<br>")}</p>` });
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "Email not sent";
  }
}

async function notifyUser(sql: Sql, opts: {
  recipientUserId: string; eventKey: string; title: string; message: string;
  targetPath: string; sourceId: string;
}) {
  await sql`
    insert into bridge_notifications(event_key, recipient_user_id, category, title, message, target_path, source_type, source_id)
    values (${opts.eventKey}, ${opts.recipientUserId}, 'INVITE', ${opts.title}, ${opts.message}, ${opts.targetPath}, 'bridge_title', ${opts.sourceId})
    on conflict (event_key) do nothing
  `.catch(() => undefined);
}


/**
 * "All approved" means genuinely approved for the channel: an accepted
 * Super Admin role invitation for that channel, or an approved
 * bridge_channel_access row when the channels flow table exists.
 * Pending/rejected/never-approved accounts never see private titles.
 */
async function approvedChannelUserIds(sql: Sql, channel: string): Promise<Set<string>> {
  // Invite acceptance is not channel approval. Only an explicit approved
  // bridge_channel_access record grants private Buyer/Investor visibility.
  const approved = await sql<{ user_id: string }>`
    select user_id from bridge_channel_access
    where channel = ${channel} and status = 'approved'
  `.catch(() => []);
  return new Set(approved.map((r) => r.user_id));
}

/** Channels-flow integration, best-effort until that PR lands. */
async function syncChannelListing(sql: Sql, titleId: string, channel: string, listed: boolean, actorId: string) {
  if (channel !== "buyer" && channel !== "investor") return;
  await sql`
    insert into bridge_channel_listings (title_id, channel, status, listed_by, listed_at, unlisted_at)
    values (${titleId}, ${channel}, ${listed ? "listed" : "unlisted"}, ${actorId},
            ${listed ? new Date().toISOString() : null}, ${listed ? null : new Date().toISOString()})
    on conflict (title_id, channel) do update
      set status = excluded.status, listed_by = excluded.listed_by,
          listed_at = case when excluded.status = 'listed' then now() else bridge_channel_listings.listed_at end,
          unlisted_at = case when excluded.status = 'unlisted' then now() else bridge_channel_listings.unlisted_at end,
          updated_at = now()
  `.catch(() => undefined);
}

async function applyTitleMaps(sql: Sql, opts: {
  titleIds: string[]; channel: string; userId: string; mappedBy: string;
}) {
  for (const titleId of opts.titleIds) {
    await sql`
      insert into bridge_title_audience_maps (title_id, channel, audience_scope, user_id, status, mapped_by)
      values (${titleId}, ${opts.channel}, 'account', ${opts.userId}, 'active', ${opts.mappedBy})
      on conflict (title_id, channel, user_id) where audience_scope = 'account'
      do update set status = 'active', mapped_by = excluded.mapped_by, updated_at = now()
    `;
    // Account-scope mapping is private to that account: it must NOT list
    // the title to every approved buyer/investor. Listing happens only on
    // an explicit all_approved map / channel-board action.
  }
}

type TitleGateRow = {
  id: string; name: string; status: string; archived: boolean;
  rights_valid: boolean; legal_approved: boolean; qc_passed: boolean;
  loop_authorized: boolean;
};

/** Canonical gate evidence per title — never trust the status label alone. */
async function titleGateRows(sql: Sql, titleIds: string[]): Promise<TitleGateRow[]> {
  if (!titleIds.length) return [];
  return sql<TitleGateRow>`
    select b.id, b.name, b.status, ((to_jsonb(b)->>'archived_at') is not null) as archived,
      exists(select 1 from bridge_rights_grants g where g.title_id = b.id and g.status = 'VALID'
        and g.window_start is not null and g.window_start <= now()
        and g.window_end is not null and g.window_end > now()) as rights_valid,
      coalesce((select lc.status = 'APPROVED' from bridge_legal_cases lc
        where lc.title_id = b.id
        order by lc.reviewed_at desc nulls last, lc.created_at desc limit 1), false) as legal_approved,
      coalesce((select q.status = 'PASSED'
          and q.reviewer_findings->0->>'masterKey' = b.master_key
          and q.reviewer_findings->0->>'posterKey' = b.poster_key
        from bridge_qc_cases q where q.title_id = b.id
        order by q.reviewed_at desc nulls last, q.created_at desc limit 1), false) as qc_passed,
      exists(select 1 from bridge_loop_publications pub
        join loop_titles lt on lt.id = pub.loop_title_id
        where pub.bridge_title_id = b.id and pub.authorization_status = 'authorized'
          and lt.published = true
          and (pub.window_start is null or pub.window_start <= now())
          and (pub.window_end is null or pub.window_end > now())) as loop_authorized
    from bridge_titles b where b.id = any(${titleIds})
  `.catch(() => [] as TitleGateRow[]);
}

/**
 * Fail-closed external-mapping guard. Buyer/investor mapping needs
 * licensing-ready status + VALID rights + legal + QC; owner mapping
 * (own title) still excludes test/archived. Returns gate evidence.
 */
async function assertTitlesMappable(sql: Sql, titleIds: string[], channel: string) {
  const rows = await titleGateRows(sql, titleIds);
  if (rows.length !== new Set(titleIds).size) throw new Error("Title not found");
  for (const r of rows) {
    const e = channel === "owner"
      ? loopInviteEligibility({ name: r.name, archived: r.archived, loopAuthorized: true })
      : mappingEligibility({
          name: r.name, status: r.status, archived: r.archived,
          rightsValid: Boolean(r.rights_valid), legalApproved: Boolean(r.legal_approved),
          qcPassed: Boolean(r.qc_passed),
        });
    if (!e.eligible) throw new Error(`"${r.name}" cannot be mapped: ${e.blockers.join("; ")}`);
  }
  return rows;
}

async function assertLoopTitleInvitable(sql: Sql, titleId: string) {
  const [r] = await titleGateRows(sql, [titleId]);
  if (!r) throw new Error("Title not found");
  const e = loopInviteEligibility({ name: r.name, archived: r.archived, loopAuthorized: Boolean(r.loop_authorized) });
  if (!e.eligible) throw new Error(`"${r.name}" cannot be invited on Loop: ${e.blockers.join("; ")}`);
  return r;
}

const iso = (v: string | Date | null) => (v ? (v instanceof Date ? v.toISOString() : String(v)) : null);

/* ---------------- Desk data ---------------- */

export const listInviteMappingDesk = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertSuperAdmin(actor);
    const sql = await getSql();
    try {
      const [invites, viewerInvites, titles, accounts, maps] = await Promise.all([
        sql<any>`select * from bridge_role_invites order by created_at desc limit 200`,
        sql<any>`select v.*, b.name as title_name from bridge_loop_viewer_invites v
                 left join bridge_titles b on b.id = v.title_id
                 order by v.created_at desc limit 200`,
        sql<any>`select b.id, b.name, b.status, b.language, b.year,
                   ((to_jsonb(b)->>'archived_at') is not null) as archived,
                   exists(select 1 from bridge_rights_grants g where g.title_id = b.id and g.status = 'VALID'
                     and g.window_start is not null and g.window_start <= now()
                     and g.window_end is not null and g.window_end > now()) as rights_valid,
                   coalesce((select lc.status = 'APPROVED' from bridge_legal_cases lc
                     where lc.title_id = b.id
                     order by lc.reviewed_at desc nulls last, lc.created_at desc limit 1), false) as legal_approved,
                   coalesce((select q.status = 'PASSED'
                       and q.reviewer_findings->0->>'masterKey' = b.master_key
                       and q.reviewer_findings->0->>'posterKey' = b.poster_key
                     from bridge_qc_cases q where q.title_id = b.id
                     order by q.reviewed_at desc nulls last, q.created_at desc limit 1), false) as qc_passed,
                   exists(select 1 from bridge_loop_publications pub
                     join loop_titles lt on lt.id = pub.loop_title_id
                     where pub.bridge_title_id = b.id and pub.authorization_status = 'authorized'
                       and lt.published = true
                       and (pub.window_start is null or pub.window_start <= now())
                       and (pub.window_end is null or pub.window_end > now())) as loop_authorized
                 from bridge_titles b
                 order by case when b.status = 'LICENSING_READY' then 0 else 1 end, b.updated_at desc limit 100`,
        sql<any>`select user_id, email, display_name, account_type, organization_name
                 from bridge_profiles
                 where account_type in ('buyer','investor') and internal_role is null
                 order by account_type, display_name limit 200`,
        sql<any>`select m.*, b.name as title_name, p.display_name as user_name, p.email as user_email
                 from bridge_title_audience_maps m
                 join bridge_titles b on b.id = m.title_id
                 left join bridge_profiles p on p.user_id = m.user_id
                 where m.status = 'active' order by m.created_at desc limit 500`,
      ]);
      const [approvedBuyers, approvedInvestors] = await Promise.all([
        approvedChannelUserIds(sql, "buyer"), approvedChannelUserIds(sql, "investor"),
      ]);
      return {
        available: true as const,
        invites: invites.map((r: any) => ({
          id: r.id, email: r.email, displayName: r.display_name, role: r.invite_role,
          titleIds: r.title_ids ?? [], status: inviteStatus({ acceptedAt: r.accepted_at, revokedAt: r.revoked_at, expiresAt: r.expires_at }),
          expiresAt: iso(r.expires_at), emailSentAt: iso(r.email_sent_at), emailError: r.email_error,
          createdAt: iso(r.created_at),
        })),
        viewerInvites: viewerInvites.map((r: any) => ({
          id: r.id, email: r.email, displayName: r.display_name, titleId: r.title_id,
          titleName: r.title_name, accessKind: r.access_kind, compHours: r.comp_hours,
          status: inviteStatus({ acceptedAt: r.accepted_at, revokedAt: r.revoked_at, expiresAt: r.expires_at }),
          expiresAt: iso(r.expires_at), emailSentAt: iso(r.email_sent_at), emailError: r.email_error,
          createdAt: iso(r.created_at),
        })),
        titles: titles.map((t: any) => {
          const e = mappingEligibility({
            name: t.name, status: t.status, archived: Boolean(t.archived),
            rightsValid: Boolean(t.rights_valid), legalApproved: Boolean(t.legal_approved),
            qcPassed: Boolean(t.qc_passed),
          });
          const loop = loopInviteEligibility({
            name: t.name, archived: Boolean(t.archived), loopAuthorized: Boolean(t.loop_authorized),
          });
          return {
            id: t.id, name: t.name, status: t.status, language: t.language, year: t.year,
            archived: Boolean(t.archived), eligible: e.eligible, blockers: e.blockers,
            loopEligible: loop.eligible,
          };
        }),
        accounts: accounts.map((a: any) => ({
          userId: a.user_id, email: a.email, displayName: a.display_name,
          accountType: a.account_type, organizationName: a.organization_name,
          approved: (a.account_type === "buyer" ? approvedBuyers : approvedInvestors).has(a.user_id),
        })),
        maps: maps.map((m: any) => ({
          id: m.id, titleId: m.title_id, titleName: m.title_name, channel: m.channel,
          scope: m.audience_scope, userId: m.user_id, userName: m.user_name, userEmail: m.user_email,
        })),
      };
    } catch (error) {
      if (isMissingSchema(error)) {
        return { available: false as const, invites: [], viewerInvites: [], titles: [], accounts: [], maps: [] };
      }
      throw error;
    }
  });

/* ---------------- Super Admin account intelligence ---------------- */

export const listAccountIntelligence = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertSuperAdmin(actor);
    const sql = await getSql();

    const profiles = await sql<any>`
      select user_id, email, display_name, account_type, organization_name,
             email_verified, to_jsonb(bridge_profiles)->>'organization_id' as organization_id,
             created_at
      from bridge_profiles
      where internal_role is null
        and account_type in ('independent_creator', 'studio', 'buyer', 'investor')
      order by created_at desc
      limit 500
    `;

    let organizationRows: any[] = [];
    let organizationEvidenceAvailable = true;
    try {
      organizationRows = await sql<any>`
        select bp.user_id,
               o.legal_name as organization_legal_name,
               o.status as organization_status,
               m.membership_role,
               m.status as membership_status,
               op.verification_status as organization_verification_status,
               (select count(*)::int from bridge_organization_documents d
                 where d.user_id = bp.user_id and d.status = 'VERIFIED') as verified_document_count,
               (select count(*)::int from bridge_organization_documents d
                 where d.user_id = bp.user_id and d.status = 'PENDING_REVIEW') as pending_document_count
        from bridge_profiles bp
        left join bridge_organizations o
          on o.id::text = to_jsonb(bp)->>'organization_id'
        left join bridge_organization_memberships m
          on m.user_id = bp.user_id and m.organization_id = o.id
        left join bridge_organization_profiles op on op.user_id = bp.user_id
        where bp.internal_role is null
          and bp.account_type in ('independent_creator', 'studio', 'buyer', 'investor')
      `;
    } catch {
      // Optional organization migrations must never turn unknown into verified.
      organizationEvidenceAvailable = false;
      organizationRows = [];
    }

    let channelRows: any[] = [];
    let channelAccessAvailable = true;
    try {
      channelRows = await sql<any>`
        select user_id, channel, status, note, requested_at, decided_at
        from bridge_channel_access
        where channel in ('buyer', 'investor')
      `;
    } catch { channelAccessAvailable = false; channelRows = []; }

    let inviteRows: any[] = [];
    let invitationsAvailable = true;
    try {
      inviteRows = await sql<any>`
        select email, invite_role, accepted_at, revoked_at, expires_at, created_at
        from bridge_role_invites
        order by created_at desc limit 1000
      `;
    } catch { invitationsAvailable = false; inviteRows = []; }

    let mappingRows: any[] = [];
    let mappingsAvailable = true;
    try {
      mappingRows = await sql<any>`
        select user_id, channel, count(*)::int as mapping_count
        from bridge_title_audience_maps
        where status = 'active' and user_id is not null
        group by user_id, channel
      `;
    } catch { mappingsAvailable = false; mappingRows = []; }

    let finishedSubmissionRows: any[] = [];
    let finishedSubmissionsAvailable = true;
    try {
      finishedSubmissionRows = await sql<any>`
        select owner_user_id, count(*)::int as submission_count
        from bridge_title_owner_submissions
        group by owner_user_id
      `;
    } catch { finishedSubmissionsAvailable = false; finishedSubmissionRows = []; }

    let conceptSubmissionRows: any[] = [];
    let conceptSubmissionsAvailable = true;
    try {
      conceptSubmissionRows = await sql<any>`
        select t.owner_user_id, count(*)::int as submission_count
        from bridge_story_concept_submissions s
        join bridge_titles t on t.id = s.title_id
        group by t.owner_user_id
      `;
    } catch { conceptSubmissionsAvailable = false; conceptSubmissionRows = []; }

    const orgByUser = new Map(organizationRows.map((r: any) => [r.user_id, r]));
    const channelByUser = new Map(channelRows.map((r: any) => [`${r.user_id}:${r.channel}`, r]));
    const mapsByUser = new Map(mappingRows.map((r: any) => [`${r.user_id}:${r.channel}`, Number(r.mapping_count)]));
    const finishedByUser = new Map(finishedSubmissionRows.map((r: any) => [r.owner_user_id, Number(r.submission_count)]));
    const conceptsByUser = new Map(conceptSubmissionRows.map((r: any) => [r.owner_user_id, Number(r.submission_count)]));

    return {
      available: true as const,
      accounts: profiles.map((p: any) => {
        const accountType = p.account_type === "independent_creator" ? "creator" : p.account_type;
        const channel = accountType === "buyer" || accountType === "investor" ? accountType : null;
        const org = orgByUser.get(p.user_id) as any;
        const access = channel ? channelByUser.get(`${p.user_id}:${channel}`) as any : null;
        const pendingInvites = inviteRows.filter((i: any) =>
          String(i.email).toLowerCase() === String(p.email).toLowerCase()
          && (i.invite_role === accountType || (accountType === "creator" && i.invite_role === "cinema_owner"))
          && !i.accepted_at && !i.revoked_at && new Date(i.expires_at).getTime() > Date.now()
        ).length;
        const organizationId = p.organization_id ?? null;
        const organizationVerification = org?.organization_verification_status ?? null;
        const membershipActive = org?.membership_status === "active" && org?.organization_status === "active";
        const verified = Boolean(p.email_verified);
        const nextAction = !verified ? "Verify email"
          : (accountType === "studio" || Boolean(p.organization_name) || Boolean(organizationId))
            && organizationVerification !== "verified" ? "Review organization evidence"
          : channel && access?.status === "pending" ? "Review channel access request"
          : channel && !access ? "No access request recorded"
          : pendingInvites ? "Review pending invitation"
          : "No pending action identified";
        return {
          userId: p.user_id,
          email: p.email,
          displayName: p.display_name,
          accountType,
          emailVerified: verified,
          profileComplete: Boolean(p.display_name && p.email),
          organizationName: p.organization_name ?? org?.organization_legal_name ?? null,
          organizationId,
          organizationStatus: org?.organization_status ?? null,
          organizationVerificationStatus: organizationVerification,
          membershipRole: org?.membership_role ?? null,
          membershipStatus: org?.membership_status ?? null,
          membershipActive: membershipActive,
          verifiedDocumentCount: organizationEvidenceAvailable && org ? Number(org.verified_document_count ?? 0) : null,
          pendingDocumentCount: organizationEvidenceAvailable && org ? Number(org.pending_document_count ?? 0) : null,
          accessStatus: access?.status ?? null,
          accessNote: access?.note ?? null,
          directTitleMappings: channel ? (mappingsAvailable ? mapsByUser.get(`${p.user_id}:${channel}`) ?? 0 : null) : 0,
          finishedFilmSubmissions: accountType === "creator" || accountType === "studio" ? (finishedSubmissionsAvailable ? finishedByUser.get(p.user_id) ?? 0 : null) : null,
          storyConceptSubmissions: accountType === "creator" || accountType === "studio" ? (conceptSubmissionsAvailable ? conceptsByUser.get(p.user_id) ?? 0 : null) : null,
          pendingInvitations: invitationsAvailable ? pendingInvites : null,
          nextAction,
          evidenceAvailability: {
            organization: organizationEvidenceAvailable,
            channelAccess: channelAccessAvailable,
            titleMappings: mappingsAvailable,
            invitations: invitationsAvailable,
            finishedSubmissions: finishedSubmissionsAvailable,
            storyConceptSubmissions: conceptSubmissionsAvailable,
          },
        };
      }),
    };
  });

export const decideChannelAccess = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    userId: z.string().min(1),
    channel: z.enum(["buyer", "investor"]),
    decision: z.enum(["approved", "rejected"]),
    note: z.string().trim().min(3).max(1000),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertSuperAdmin(actor);
    const sql = await getSql();

    const [target] = await sql<any>`
      select bp.user_id, bp.account_type, bp.email_verified,
             op.verification_status as organization_verification_status,
             exists(
               select 1 from bridge_organization_memberships m
               join bridge_organizations o on o.id = m.organization_id
               where m.user_id = bp.user_id and m.status = 'active' and o.status = 'active'
             ) as active_membership
      from bridge_profiles bp
      left join bridge_organization_profiles op on op.user_id = bp.user_id
      where bp.user_id = ${data.userId} and bp.internal_role is null
      limit 1
    `;
    if (!target || target.account_type !== data.channel) {
      throw new Error(`Selected account is not a ${data.channel} account`);
    }
    if (data.decision === "approved") {
      if (!target.email_verified) throw new Error("Verified email is required before channel approval");
      if (target.organization_verification_status !== "verified" || !target.active_membership) {
        throw new Error("Verified organization evidence and an active organization membership are required before channel approval");
      }
    }

    await sql.transaction(async (tx) => {
      const [request] = await tx<any>`
        select status from bridge_channel_access
        where user_id = ${data.userId} and channel = ${data.channel}
        for update
      `;
      if (!request || request.status !== "pending") {
        throw new Error("Only an existing pending access request can be approved or rejected");
      }
      await tx`
        update bridge_channel_access
        set status = ${data.decision}, note = ${data.note},
            decided_by = ${actor.userId}, decided_at = now(), updated_at = now()
        where user_id = ${data.userId} and channel = ${data.channel} and status = 'pending'
      `;
      await writeAudit({
        actorUserId: actor.userId,
        action: data.decision === "approved" ? "channel_access.approved" : "channel_access.rejected",
        entityType: "bridge_channel_access",
        entityId: `${data.userId}:${data.channel}`,
        metadata: {
          targetUserId: data.userId,
          channel: data.channel,
          decision: data.decision,
          note: data.note,
          organizationVerificationStatus: target.organization_verification_status ?? "not_available",
          activeMembership: Boolean(target.active_membership),
          titleMappingPerformed: false,
        },
      }, tx);
    });
    return { decided: true, decision: data.decision };
  });

/* ---------------- Role invitations ---------------- */

const roleInviteInput = z.object({
  email: z.string().email(),
  displayName: z.string().max(120).optional(),
  role: z.enum(INVITE_ROLES),
  titleIds: z.array(z.string().min(1)).max(50).default([]),
});

export const createRoleInvite = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(roleInviteInput)
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertSuperAdmin(actor);
    const sql = await getSql();
    const email = data.email.trim().toLowerCase();
    const role = data.role as InviteRole;
    const titleIds = [...new Set(data.titleIds)];
    const inviteChannel = channelForInviteRole(role);
    if (titleIds.length && !inviteChannel) {
      throw new Error("Titles can only be suggested for Buyer, Investor or Cinema Owner invitations");
    }
    if (titleIds.length && inviteChannel) await assertTitlesMappable(sql, titleIds, inviteChannel);

    const [existing] = await sql<{ user_id: string }>`
      select user_id from bridge_profiles
      where lower(email) = ${email} and internal_role is null limit 1
    `;
    if (existing) {
      throw new Error(
        "An existing Bridge account was found. Review its profile, organization and access status in Super Admin Intelligence. This invite form cannot approve or change an existing account."
      );
    }

    const [duplicate] = await sql<{ id: string }>`
      select id from bridge_role_invites
      where lower(email) = ${email} and invite_role = ${role}
        and accepted_at is null and revoked_at is null and expires_at > now()
      order by created_at desc limit 1
    `;
    if (duplicate) {
      throw new Error("A pending invitation already exists for this email and role. Review or resend the existing invitation instead of creating a duplicate.");
    }

    const { token, hash } = tokenPair();
    const id = randomBytes(16).toString("hex");
    await sql`
      insert into bridge_role_invites (id, email, display_name, invite_role, title_ids, token_hash, invited_by, expires_at)
      values (${id}, ${email}, ${data.displayName?.trim() || null}, ${role}, ${titleIds}, ${hash},
              ${actor.userId}, ${new Date(Date.now() + 14 * 24 * 3600 * 1000).toISOString()})
    `;
    const url = bridgeInvitationUrl(token, bridgeEnv.appUrl());
    const emailError = await mailBestEffort(
      email,
      `You are invited to Crayons Bridge as ${inviteRoleLabel(role)}`,
      `Hello${data.displayName ? ` ${data.displayName}` : ""},\n\nYou are invited to join Crayons Bridge as ${inviteRoleLabel(role)}.\n\nAccept your invitation:\n${url}\n\nThis link expires in 14 days.\n`,
    );
    await sql`update bridge_role_invites
              set email_sent_at = ${emailError ? null : new Date().toISOString()},
                  email_error = ${emailError}, updated_at = now()
              where id = ${id}`;
    await writeAudit({
      actorUserId: actor.userId, action: "invite.role_created",
      entityType: "bridge_role_invite", entityId: id,
      metadata: { email, role, titleSuggestions: titleIds, existingAccount: false, emailSent: !emailError },
    });
    return { id, inviteUrl: url, emailSent: !emailError, emailError, appliedToExisting: false };
  });

export const resendRoleInvite = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().min(1) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertSuperAdmin(actor);
    const sql = await getSql();
    const [row] = await sql<any>`select * from bridge_role_invites where id = ${data.id} limit 1`;
    if (!row) throw new Error("Invite not found");
    if (row.accepted_at) throw new Error("Invite already accepted");
    if (row.revoked_at) throw new Error("Invite was revoked");
    const { token, hash } = tokenPair();
    await sql`update bridge_role_invites
              set token_hash = ${hash},
                  expires_at = ${new Date(Date.now() + 14 * 24 * 3600 * 1000).toISOString()},
                  updated_at = now()
              where id = ${data.id}`;
    const url = bridgeInvitationUrl(token, bridgeEnv.appUrl());
    const emailError = await mailBestEffort(
      row.email,
      `Reminder: your Crayons Bridge ${inviteRoleLabel(row.invite_role)} invitation`,
      `Hello${row.display_name ? ` ${row.display_name}` : ""},\n\nYour invitation to join Crayons Bridge as ${inviteRoleLabel(row.invite_role)} is still open.\n\nAccept:\n${url}\n\nThis link expires in 14 days.\n`,
    );
    await sql`update bridge_role_invites
              set email_sent_at = ${emailError ? null : new Date().toISOString()},
                  email_error = ${emailError}, updated_at = now()
              where id = ${data.id}`;
    await writeAudit({
      actorUserId: actor.userId, action: "invite.role_resent",
      entityType: "bridge_role_invite", entityId: data.id,
      metadata: { email: row.email, role: row.invite_role, emailSent: !emailError },
    });
    return { inviteUrl: url, emailSent: !emailError, emailError };
  });

export const revokeRoleInvite = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().min(1) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertSuperAdmin(actor);
    const sql = await getSql();
    const rows = await sql<{ id: string }>`
      update bridge_role_invites set revoked_at = now(), updated_at = now()
      where id = ${data.id} and accepted_at is null and revoked_at is null
      returning id
    `;
    if (!rows.length) throw new Error("Invite is not pending");
    await writeAudit({
      actorUserId: actor.userId, action: "invite.role_revoked",
      entityType: "bridge_role_invite", entityId: data.id, metadata: {},
    });
    return { revoked: true };
  });

/**
 * Called from completeOnboarding when the signup carried an invite
 * token. Returns the forced account type, or null when the token is
 * not a role invite (internal invites keep their existing path).
 */
export async function consumeRoleInviteOnOnboarding(
  sql: Sql,
  opts: { token: string; email: string; userId: string },
): Promise<{ accountType: string; role: InviteRole; displayName: string | null } | null> {
  const hash = createHash("sha256").update(opts.token).digest("hex");
  let rows: any[];
  try {
    rows = await sql<any>`select * from bridge_role_invites where token_hash = ${hash} limit 1`;
  } catch (error) {
    if (isMissingSchema(error)) return null;
    throw error;
  }
  const inv = rows[0];
  if (!inv) return null;
  if (inv.accepted_at || inv.revoked_at || new Date(inv.expires_at) < new Date()) {
    throw new Error("Invite is invalid or expired");
  }
  if (String(inv.email).toLowerCase() !== opts.email.toLowerCase()) {
    throw new Error("Invite email does not match this account");
  }
  const role = inv.invite_role as InviteRole;
  const channel = channelForInviteRole(role);
  const titleIds: string[] = Array.isArray(inv.title_ids) ? inv.title_ids.map(String) : [];
  // Applied after the profile row exists; caller invokes this post-insert
  // via applyConsumedRoleInvite. Here we only validate + report the role.
  void channel; void titleIds;
  return { accountType: accountTypeForInviteRole(role), role, displayName: inv.display_name ?? null };
}

export async function applyConsumedRoleInvite(
  sql: Sql,
  opts: { token: string; userId: string },
): Promise<void> {
  const hash = createHash("sha256").update(opts.token).digest("hex");
  const [inv] = await sql<any>`select * from bridge_role_invites where token_hash = ${hash} limit 1`
    .catch(() => [] as any[]);
  if (!inv || inv.accepted_at) return;
  const role = inv.invite_role as InviteRole;
  const channel = channelForInviteRole(role);
  const titleIds: string[] = Array.isArray(inv.title_ids) ? inv.title_ids.map(String) : [];

  // Accepting an invitation establishes the account role only. Buyer and
  // Investor channel access remains pending until a separate Super Admin
  // approval. Any title mapping is also a separate explicit action.
  if (channel === "buyer" || channel === "investor") {
    await sql`
      insert into bridge_channel_access (user_id, channel, status, note)
      values (${opts.userId}, ${channel}, 'pending', 'Invitation accepted; awaiting Super Admin review')
      on conflict (user_id, channel) do nothing
    `.catch(() => undefined);
  }
  await sql`update bridge_role_invites
            set accepted_at = now(), accepted_user_id = ${opts.userId}, updated_at = now()
            where id = ${inv.id} and accepted_at is null`;
  await writeAudit({
    actorUserId: opts.userId, action: "invite.role_accepted",
    entityType: "bridge_role_invite", entityId: inv.id,
    metadata: { role, titleIds, channelAccessApprovalRequired: channel === "buyer" || channel === "investor", titleMappingRequired: titleIds.length > 0 },
  }).catch(() => undefined);
}

/* ---------------- Title audience mapping ---------------- */

export const mapTitleToAudience = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(1),
    channel: z.enum(["buyer", "investor"]),
    scope: z.enum(["account", "all_approved"]),
    userIds: z.array(z.string().min(1)).max(200).default([]),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertSuperAdmin(actor);
    const sql = await getSql();
    const [title] = await sql<{ id: string; name: string }>`
      select id, name from bridge_titles where id = ${data.titleId} limit 1
    `;
    if (!title) throw new Error("Title not found");
    const [gateRow] = await assertTitlesMappable(sql, [data.titleId], data.channel);

    let recipients: Array<{ user_id: string; email: string }> = [];
    if (data.scope === "account") {
      if (!data.userIds.length) throw new Error("Select at least one account");
      recipients = await sql<{ user_id: string; email: string }>`
        select user_id, email from bridge_profiles
        where user_id = any(${[...new Set(data.userIds)]})
          and account_type = ${data.channel} and internal_role is null
      `;
      if (recipients.length !== new Set(data.userIds).size) {
        throw new Error(`Every selected account must be a ${data.channel} account`);
      }
      const approvedIds = await approvedChannelUserIds(sql, data.channel);
      if (recipients.some((r) => !approvedIds.has(r.user_id))) {
        throw new Error(`Every selected account must be approved for the ${data.channel} channel first`);
      }
      await applyTitleMaps(sql, {
        titleIds: [data.titleId], channel: data.channel,
        userId: recipients[0]!.user_id, mappedBy: actor.userId,
      });
      for (const r of recipients.slice(1)) {
        await applyTitleMaps(sql, {
          titleIds: [data.titleId], channel: data.channel, userId: r.user_id, mappedBy: actor.userId,
        });
      }
    } else {
      await sql`
        insert into bridge_title_audience_maps (title_id, channel, audience_scope, user_id, status, mapped_by)
        values (${data.titleId}, ${data.channel}, 'all_approved', null, 'active', ${actor.userId})
        on conflict (title_id, channel) where audience_scope = 'all_approved'
        do update set status = 'active', mapped_by = excluded.mapped_by, updated_at = now()
      `;
      await syncChannelListing(sql, data.titleId, data.channel, true, actor.userId);
      const approvedIds = await approvedChannelUserIds(sql, data.channel);
      const candidates = await sql<{ user_id: string; email: string }>`
        select user_id, email from bridge_profiles
        where account_type = ${data.channel} and internal_role is null limit 500
      `;
      recipients = candidates.filter((r) => approvedIds.has(r.user_id));
    }

    // Backend automation: every mapped account is notified + emailed.
    const stamp = Date.now();
    for (const r of recipients) {
      await notifyUser(sql, {
        recipientUserId: r.user_id,
        eventKey: `title-mapped:${data.titleId}:${data.channel}:${r.user_id}:${stamp}`,
        title: `New title for you: ${title.name}`,
        message: `"${title.name}" was mapped to your ${data.channel} account by Crayons Bridge. Availability and terms are confirmed during enquiry.`,
        targetPath: data.channel === "buyer" ? "/buyer" : "/investor",
        sourceId: data.titleId,
      });
      await mailBestEffort(
        r.email,
        `Crayons Bridge: "${title.name}" is available for ${data.channel === "buyer" ? "licensing" : "investment"} enquiry`,
        `Hello,\n\n"${title.name}" has been mapped to your Crayons Bridge ${data.channel} account.\n\nSign in to view the private listing and send an enquiry. Availability and terms are confirmed during enquiry.\n`,
      );
    }
    await writeAudit({
      actorUserId: actor.userId, action: "title.audience_mapped",
      entityType: "bridge_title", entityId: data.titleId,
      metadata: {
        channel: data.channel, scope: data.scope, userIds: recipients.map((r) => r.user_id),
        evidence: gateRow ? {
          status: gateRow.status, rightsValid: Boolean(gateRow.rights_valid),
          legalApproved: Boolean(gateRow.legal_approved), qcPassed: Boolean(gateRow.qc_passed),
        } : null,
        grantsPlaybackOrDownload: false,
      },
    });
    return { mapped: true, notified: recipients.length };
  });

export const unmapTitleAudience = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ mapId: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertSuperAdmin(actor);
    const sql = await getSql();
    const [row] = await sql<any>`
      update bridge_title_audience_maps set status = 'unmapped', updated_at = now()
      where id = ${data.mapId}::uuid and status = 'active'
      returning title_id, channel, audience_scope, user_id
    `;
    if (!row) throw new Error("Mapping not found or already removed");
    const [remaining] = await sql<{ n: number }>`
      select count(*)::int as n from bridge_title_audience_maps
      where title_id = ${row.title_id} and channel = ${row.channel} and status = 'active'
        and audience_scope = 'all_approved'
    `;
    if (!remaining?.n) await syncChannelListing(sql, row.title_id, row.channel, false, actor.userId);
    await writeAudit({
      actorUserId: actor.userId, action: "title.audience_unmapped",
      entityType: "bridge_title", entityId: row.title_id,
      metadata: { channel: row.channel, scope: row.audience_scope, userId: row.user_id },
    });
    return { unmapped: true };
  });

/** Private mapped titles for the signed-in buyer/investor/owner. */
export const listMyMappedTitles = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole) return { available: true as const, titles: [] };
    const channel = actor.accountType === "buyer" ? "buyer"
      : actor.accountType === "investor" ? "investor"
      : actor.accountType === "independent_creator" ? "owner" : null;
    if (!channel) return { available: true as const, titles: [] };
    const sql = await getSql();
    const channelApproved = channel === "owner"
      ? true
      : (await approvedChannelUserIds(sql, channel)).has(actor.userId);
    try {
      const rows = await sql<any>`
        select distinct b.id, b.name, b.synopsis, b.language, b.year, b.runtime_minutes, b.status,
          exists(select 1 from bridge_rights_grants g where g.title_id = b.id and g.status = 'VALID'
            and g.window_start is not null and g.window_start <= now()
            and g.window_end is not null and g.window_end > now()) as rights_valid,
          coalesce((select lc.status = 'APPROVED' from bridge_legal_cases lc
            where lc.title_id = b.id
            order by lc.reviewed_at desc nulls last, lc.created_at desc limit 1), false) as legal_approved,
          coalesce((select q.status = 'PASSED'
              and q.reviewer_findings->0->>'masterKey' = b.master_key
              and q.reviewer_findings->0->>'posterKey' = b.poster_key
            from bridge_qc_cases q where q.title_id = b.id
            order by q.reviewed_at desc nulls last, q.created_at desc limit 1), false) as qc_passed
        from bridge_title_audience_maps m
        join bridge_titles b on b.id = m.title_id
        where m.channel = ${channel} and m.status = 'active'
          and (to_jsonb(b)->>'archived_at') is null
          and (${channel} = 'owner' or (
            b.status in ('LICENSING_READY','LIVE_FOR_BUYERS','IN_NEGOTIATION','LICENSED','DELIVERED')
            and exists(select 1 from bridge_rights_grants g where g.title_id = b.id and g.status = 'VALID'
              and g.window_start is not null and g.window_start <= now()
              and g.window_end is not null and g.window_end > now())
            and coalesce((select lc.status = 'APPROVED' from bridge_legal_cases lc
              where lc.title_id = b.id
              order by lc.reviewed_at desc nulls last, lc.created_at desc limit 1), false)
            and coalesce((select q.status = 'PASSED'
                and q.reviewer_findings->0->>'masterKey' = b.master_key
                and q.reviewer_findings->0->>'posterKey' = b.poster_key
              from bridge_qc_cases q where q.title_id = b.id
              order by q.reviewed_at desc nulls last, q.created_at desc limit 1), false)
          ))
          and ${channelApproved} and (m.audience_scope = 'all_approved' or m.user_id = ${actor.userId})
        order by b.name limit 100
      `;
      return {
        available: true as const,
        // Read-time guard incl. test-name exclusion SQL cannot express.
        titles: rows.filter((r: any) => channel === "owner"
          ? loopInviteEligibility({ name: r.name, loopAuthorized: true }).eligible
          : mappingEligibility({
              name: r.name, status: r.status,
              rightsValid: Boolean(r.rights_valid), legalApproved: Boolean(r.legal_approved),
              qcPassed: Boolean(r.qc_passed),
            }).eligible).map((r: any) => ({
          id: r.id, name: r.name, synopsis: r.synopsis, language: r.language,
          year: r.year, runtimeMinutes: r.runtime_minutes, status: r.status,
          badge: mappedTitleBadge({
            rightsValid: Boolean(r.rights_valid),
            legalApproved: Boolean(r.legal_approved),
            qcPassed: Boolean(r.qc_passed),
          }),
        })),
      };
    } catch (error) {
      if (isMissingSchema(error)) return { available: false as const, titles: [] };
      throw error;
    }
  });

/* ---------------- Loop viewer invitations ---------------- */

export const createLoopViewerInvite = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    email: z.string().email(),
    displayName: z.string().max(120).optional(),
    titleId: z.string().min(1).optional(),
    accessKind: z.enum(["rent", "comp_preview"]).default("rent"),
    compHours: z.number().int().min(1).max(168).optional(),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertSuperAdmin(actor);
    const problem = validateLoopInvite(data.accessKind, data.compHours ?? null);
    if (problem) throw new Error(problem);
    const sql = await getSql();
    let titleName: string | null = null;
    let titleSlug: string | null = null;
    if (data.titleId) {
      const [t] = await sql<{ name: string; slug: string }>`
        select name, slug from bridge_titles where id = ${data.titleId} limit 1
      `;
      if (!t) throw new Error("Title not found");
      await assertLoopTitleInvitable(sql, data.titleId);
      titleName = t.name; titleSlug = t.slug;
    }
    const { token, hash } = tokenPair();
    const id = randomBytes(16).toString("hex");
    const email = data.email.trim().toLowerCase();
    await sql`
      insert into bridge_loop_viewer_invites
        (id, email, display_name, title_id, access_kind, comp_hours, token_hash, invited_by, expires_at)
      values (${id}, ${email}, ${data.displayName?.trim() || null}, ${data.titleId ?? null},
              ${data.accessKind}, ${data.accessKind === "comp_preview" ? data.compHours : null},
              ${hash}, ${actor.userId}, ${new Date(Date.now() + 14 * 24 * 3600 * 1000).toISOString()})
    `;
    const loopUrl = `https://crayonsloop.in${titleSlug ? `/film/${titleSlug}` : ""}?invite=${token}`;
    const accessLine = data.accessKind === "comp_preview"
      ? `Super Admin has approved a complimentary preview window of ${data.compHours} hours for you.`
      : "You can rent and watch on Crayons Loop.";
    const emailError = await mailBestEffort(
      email,
      titleName ? `You are invited to watch "${titleName}" on Crayons Loop` : "You are invited to Crayons Loop",
      `Hello${data.displayName ? ` ${data.displayName}` : ""},\n\n${titleName ? `You are invited to watch "${titleName}" on Crayons Loop.` : "You are invited to Crayons Loop, our streaming destination."} ${accessLine}\n\nOpen Crayons Loop:\n${loopUrl}\n`,
    );
    await sql`update bridge_loop_viewer_invites
              set email_sent_at = ${emailError ? null : new Date().toISOString()},
                  email_error = ${emailError}, updated_at = now()
              where id = ${id}`;
    await writeAudit({
      actorUserId: actor.userId, action: "invite.loop_viewer_created",
      entityType: "bridge_loop_viewer_invite", entityId: id,
      metadata: { email, titleId: data.titleId ?? null, accessKind: data.accessKind, compHours: data.compHours ?? null, emailSent: !emailError },
    });
    return { id, inviteUrl: loopUrl, emailSent: !emailError, emailError };
  });

export const resendLoopViewerInvite = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().min(1) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertSuperAdmin(actor);
    const sql = await getSql();
    const [row] = await sql<any>`
      select v.*, b.name as title_name, b.slug as title_slug
      from bridge_loop_viewer_invites v left join bridge_titles b on b.id = v.title_id
      where v.id = ${data.id} limit 1
    `;
    if (!row) throw new Error("Invite not found");
    if (row.revoked_at) throw new Error("Invite was revoked");
    if (row.title_id) await assertLoopTitleInvitable(sql, row.title_id);
    const { token, hash } = tokenPair();
    await sql`update bridge_loop_viewer_invites
              set token_hash = ${hash},
                  expires_at = ${new Date(Date.now() + 14 * 24 * 3600 * 1000).toISOString()},
                  updated_at = now()
              where id = ${data.id}`;
    const loopUrl = `https://crayonsloop.in${row.title_slug ? `/film/${row.title_slug}` : ""}?invite=${token}`;
    const emailError = await mailBestEffort(
      row.email,
      row.title_name ? `Reminder: watch "${row.title_name}" on Crayons Loop` : "Reminder: your Crayons Loop invitation",
      `Hello${row.display_name ? ` ${row.display_name}` : ""},\n\nYour Crayons Loop invitation is still open.\n\n${loopUrl}\n`,
    );
    await sql`update bridge_loop_viewer_invites
              set email_sent_at = ${emailError ? null : new Date().toISOString()},
                  email_error = ${emailError}, updated_at = now()
              where id = ${data.id}`;
    await writeAudit({
      actorUserId: actor.userId, action: "invite.loop_viewer_resent",
      entityType: "bridge_loop_viewer_invite", entityId: data.id,
      metadata: { email: row.email, emailSent: !emailError },
    });
    return { inviteUrl: loopUrl, emailSent: !emailError, emailError };
  });

export const revokeLoopViewerInvite = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().min(1) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertSuperAdmin(actor);
    const sql = await getSql();
    const rows = await sql<{ id: string }>`
      update bridge_loop_viewer_invites set revoked_at = now(), updated_at = now()
      where id = ${data.id} and revoked_at is null
      returning id
    `;
    if (!rows.length) throw new Error("Invite not found or already revoked");
    await writeAudit({
      actorUserId: actor.userId, action: "invite.loop_viewer_revoked",
      entityType: "bridge_loop_viewer_invite", entityId: data.id, metadata: {},
    });
    return { revoked: true };
  });
