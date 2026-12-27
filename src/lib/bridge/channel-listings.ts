import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql, type Sql } from "@/lib/db";
import { writeAudit } from "./audit";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor, type BridgeActor } from "./session";
import {
  canManageChannels,
  canViewPrivateListing,
  channelBadge,
  channelEligibility,
  isHiddenFromChannelBoard,
  completenessPercent,
  missingSubmissionItems,
  routingReadiness,
  type Channel,
  type ChannelAccessStatus,
} from "./channel-listings-logic";

/**
 * Unified submission-to-channels flow (Abijith, 2026-12-19):
 * Creator/Studio submits once -> Super Admin inbox -> Super Admin routes
 * the title to Loop (public, existing gated publish flow), Buyers
 * (private listing, approved buyer accounts only) and/or Investors
 * (private listing, approved investor accounts only).
 *
 * Private listings never expose master/poster keys, agreement documents
 * or owner contacts, and never claim rights clearance the gates have
 * not actually passed. If the channel migration has not been applied
 * yet, every function fails closed with `available: false` instead of
 * erroring dashboards (same pattern as story-concept credits).
 */

const channelSchema = z.enum(["buyer", "investor"]);

function isMissingChannelSchema(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /(bridge_channel_(listings|access|enquiries)|bridge_title_audience_maps)/.test(message)
    && /(does not exist|relation|undefined_table|42P01)/i.test(message);
}

function assertSuperAdmin(actor: BridgeActor) {
  if (!canManageChannels(actor.internalRole, actor.emailVerified)) {
    throw new Error("Super Admin required");
  }
}

async function notifyUser(
  sql: Sql,
  opts: { recipientUserId: string; eventKey: string; category: string; title: string; message: string; targetPath: string; sourceId: string; sourceType?: string },
) {
  await sql`
    insert into bridge_notifications(event_key, recipient_user_id, category, title, message, target_path, source_type, source_id)
    values (${opts.eventKey}, ${opts.recipientUserId}, ${opts.category}, ${opts.title}, ${opts.message}, ${opts.targetPath}, ${opts.sourceType ?? 'bridge_title'}, ${opts.sourceId})
    on conflict (event_key) do nothing
  `;
}

async function mailBestEffort(to: string | null | undefined, subject: string, text: string) {
  if (!to) return;
  try {
    const { sendBridgeMail } = await import("./mail.server");
    const escaped = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    await sendBridgeMail({ to, subject, text, html: `<p>${escaped.replaceAll("\n", "<br>")}</p>` });
  } catch (error) {
    console.warn("[bridge-channels] email not sent", error instanceof Error ? error.message : error);
  }
}

async function superAdmins(sql: Sql) {
  return sql<{ user_id: string; email: string }>`
    select user_id, email from bridge_profiles where internal_role = 'super_admin'
  `;
}

/** Notify Super Admin (in-app queue derives from audit; email best-effort). */
export async function notifySuperAdminOfSubmission(
  sql: Sql,
  titleId: string,
  titleName: string,
  owner?: { userId: string; email?: string | null },
) {
  // Backend auto-evaluates completeness + gates; no manual check needed
  // before the submission reaches the Super Admin inbox.
  const [row] = await sql<{
    name: string; status: string; archived_at: string | null;
    synopsis: string; language: string; year: number | null;
    runtime_minutes: number | null; poster_key: string | null; master_key: string | null;
    rights_valid: boolean; legal_approved: boolean; qc_passed: boolean;
  }>`
    select b.name, b.status, (to_jsonb(b)->>'archived_at') as archived_at,
      b.synopsis, b.language, b.year, b.runtime_minutes, b.poster_key, b.master_key,
      exists(select 1 from bridge_rights_grants g where g.title_id = b.id and g.status = 'VALID'
      and g.languages @> jsonb_build_array(b.language)
      and g.window_start is not null and g.window_end is not null
      and g.window_start <= now() and g.window_end > now()) as rights_valid,
      exists(select 1 from bridge_legal_cases lc
      join bridge_rights_grants g on g.id::text = lc.evidence->0->>'grantId'
      where lc.title_id = b.id and lc.status = 'APPROVED' and g.title_id = b.id
        and g.status = 'VALID' and g.languages @> jsonb_build_array(b.language) and g.window_start is not null and g.window_end is not null
        and g.window_start <= now() and g.window_end > now()) as legal_approved,
      exists(select 1 from bridge_qc_cases q where q.title_id = b.id and q.status = 'PASSED'
      and q.reviewer_findings->0->>'masterKey' = b.master_key
      and q.reviewer_findings->0->>'posterKey' = b.poster_key
      and not exists(select 1 from bridge_qc_cases q2 where q2.title_id = b.id
        and q2.created_at > q.created_at)) as qc_passed
    from bridge_titles b where b.id = ${titleId} limit 1
  `;
  const completeness = {
    name: row?.name ?? titleName, status: row?.status ?? null, archivedAt: row?.archived_at ?? null,
    synopsis: row?.synopsis ?? null, language: row?.language ?? null, year: row?.year ?? null,
    runtimeMinutes: row?.runtime_minutes ?? null, posterKey: row?.poster_key ?? null,
    masterKey: row?.master_key ?? null,
  };
  const routing = routingReadiness(completeness, {
    rightsValid: Boolean(row?.rights_valid),
    legalApproved: Boolean(row?.legal_approved),
    qcPassed: Boolean(row?.qc_passed),
  });
  const missing = missingSubmissionItems(completeness);
  const summary = routing.ready
    ? "Auto-check: complete, rights/legal/QC gates pass — ready to route."
    : `Auto-check blockers: ${routing.blockers.join("; ")}.`;
  for (const admin of await superAdmins(sql)) {
    await mailBestEffort(
      admin.email,
      `New Bridge submission: ${titleName}`,
      `A new film submission "${titleName}" (${titleId}) is waiting in the Super Admin submissions inbox.\n${summary}\nRoute it to Loop, Buyers or Investors from Super Admin.`,
    );
  }
  // Automatic missing-item reminder to the owner — no manual chasing.
  if (owner && missing.length) {
    await notifyUser(sql, {
      recipientUserId: owner.userId,
      eventKey: `submission-missing:${titleId}`,
      category: "SUBMISSION",
      title: `Submission received: ${titleName} — ${missing.length} item(s) still needed`,
      message: `Bridge received your submission. Still needed: ${missing.join(", ")}. Add them in your film workspace and we will notify you of the next step.`,
      targetPath: `/title/${titleId}`,
      sourceId: titleId,
    }).catch(() => undefined);
    await mailBestEffort(
      owner.email,
      `Bridge submission received: ${titleName}`,
      `Your submission is with Bridge. Still needed: ${missing.join(", ")}. Add them in your film workspace — we will notify you at each step.`,
    );
  }
}

type BoardRow = {
  id: string; name: string; status: string; language: string;
  year: number | null; runtime_minutes: number | null; synopsis: string;
  poster_key: string | null; master_key: string | null;
  owner_user_id: string; owner_name: string | null; owner_email: string | null;
  owner_account_type: string; updated_at: string | Date;
  rights_valid: boolean; legal_approved: boolean; qc_passed: boolean;
  loop_published: boolean;
  buyer_status: string | null; investor_status: string | null;
  buyer_headline: string | null; buyer_terms: string | null;
  investor_headline: string | null; investor_terms: string | null;
  investor_ask_paise: number | string | null;
  enquiry_count: number | string;
  buyer_channels: unknown;
  archived_at: string | null;
};

const boardSelect = (sql: Sql) => sql<BoardRow>`
  select b.id, b.name, b.status, b.language, b.year, b.runtime_minutes, b.synopsis,
    b.poster_key, b.master_key, b.owner_user_id, b.owner_account_type, b.updated_at,
    p.display_name as owner_name, p.email as owner_email,
    exists(select 1 from bridge_rights_grants g where g.title_id = b.id and g.status = 'VALID'
      and g.languages @> jsonb_build_array(b.language)
      and g.window_start is not null and g.window_end is not null
      and g.window_start <= now() and g.window_end > now()) as rights_valid,
    exists(select 1 from bridge_legal_cases lc
      join bridge_rights_grants g on g.id::text = lc.evidence->0->>'grantId'
      where lc.title_id = b.id and lc.status = 'APPROVED' and g.title_id = b.id
        and g.status = 'VALID' and g.languages @> jsonb_build_array(b.language) and g.window_start is not null and g.window_end is not null
        and g.window_start <= now() and g.window_end > now()) as legal_approved,
    exists(select 1 from bridge_qc_cases q where q.title_id = b.id and q.status = 'PASSED'
      and q.reviewer_findings->0->>'masterKey' = b.master_key
      and q.reviewer_findings->0->>'posterKey' = b.poster_key
      and not exists(select 1 from bridge_qc_cases q2 where q2.title_id = b.id
        and q2.created_at > q.created_at)) as qc_passed,
    exists(
      select 1 from bridge_loop_publications lp
      join loop_titles lt on lt.id = lp.loop_title_id
      where lp.bridge_title_id = b.id and lt.published
    ) as loop_published,
    bl.status as buyer_status, il.status as investor_status,
    bl.headline as buyer_headline, bl.terms_note as buyer_terms,
    il.headline as investor_headline, il.terms_note as investor_terms,
    il.ask_amount_paise as investor_ask_paise,
    (select count(*) from bridge_channel_enquiries e where e.title_id = b.id) as enquiry_count,
    intake.buyer_channels as buyer_channels,
    (to_jsonb(b)->>'archived_at') as archived_at
  from bridge_titles b
  left join bridge_profiles p on p.user_id = b.owner_user_id
  left join bridge_channel_listings bl on bl.title_id = b.id and bl.channel = 'buyer'
  left join bridge_channel_listings il on il.title_id = b.id and il.channel = 'investor'
  left join bridge_title_submission_intake intake on intake.title_id = b.id
  order by b.updated_at desc limit 200
`;

function mapBoardRow(row: BoardRow) {
  const completeness = {
    name: row.name, status: row.status, archivedAt: row.archived_at,
    synopsis: row.synopsis, language: row.language, year: row.year,
    runtimeMinutes: row.runtime_minutes, posterKey: row.poster_key, masterKey: row.master_key,
  };
  const gates = { rightsValid: row.rights_valid, legalApproved: row.legal_approved, qcPassed: row.qc_passed };
  return {
    titleId: row.id,
    name: row.name,
    status: row.status,
    language: row.language,
    year: row.year,
    runtimeMinutes: row.runtime_minutes,
    ownerName: row.owner_name,
    ownerEmail: row.owner_email,
    ownerAccountType: row.owner_account_type,
    completenessPercent: completenessPercent(completeness),
    missing: missingSubmissionItems(completeness),
    gates,
    badge: channelBadge(gates),
    routing: routingReadiness(completeness, gates),
    eligibility: channelEligibility(completeness, gates),
    archivedAt: row.archived_at,
    loopPublished: row.loop_published,
    buyer: { listed: row.buyer_status === "listed", headline: row.buyer_headline, termsNote: row.buyer_terms },
    investor: {
      listed: row.investor_status === "listed",
      headline: row.investor_headline,
      termsNote: row.investor_terms,
      askAmountPaise: row.investor_ask_paise == null ? null : Number(row.investor_ask_paise),
    },
    enquiryCount: Number(row.enquiry_count ?? 0),
    requestedChannels: (Array.isArray(row.buyer_channels) ? row.buyer_channels : [])
      .filter((c): c is string => typeof c === "string" && c.startsWith("channel:"))
      .map((c) => ({ "channel:loop": "Crayons Loop", "channel:buyers": "Private buyers", "channel:investors": "Private investors" })[c] ?? c),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

export type ChannelBoardTitle = ReturnType<typeof mapBoardRow>;
export type ChannelAccessRequest = {
  userId: string; channel: Channel; status: string; note: string | null;
  requestedAt: string; email: string | null; displayName: string | null; accountType: string | null;
};
export type ChannelEnquiry = {
  id: string; titleId: string; titleName: string; channel: Channel;
  message: string; status: string; createdAt: string;
  enquirerName: string | null; enquirerEmail: string | null;
};
export type PrivateListing = {
  titleId: string; name: string; synopsis: string; language: string;
  year: number | null; runtimeMinutes: number | null; status: string;
  headline: string | null; termsNote: string | null; askAmountPaise: number | null;
  badge: { cleared: boolean; label: string };
};

/** Super Admin submissions inbox + channel controls data. */
export const listChannelBoard = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertSuperAdmin(actor);
    const sql = await getSql();
    try {
      const [rows, access, enquiries] = await Promise.all([
        boardSelect(sql),
        sql<{ user_id: string; channel: Channel; status: string; note: string | null; requested_at: string | Date; email: string | null; display_name: string | null; account_type: string | null }>`
          select a.user_id, a.channel, a.status, a.note, a.requested_at,
            p.email, p.display_name, p.account_type
          from bridge_channel_access a
          left join bridge_profiles p on p.user_id = a.user_id
          order by (a.status = 'pending') desc, a.requested_at desc limit 100
        `,
        sql<{ id: string; title_id: string; title_name: string; channel: Channel; message: string; status: string; created_at: string | Date; enquirer_name: string | null; enquirer_email: string | null }>`
          select e.id, e.title_id, b.name as title_name, e.channel, e.message, e.status, e.created_at,
            p.display_name as enquirer_name, p.email as enquirer_email
          from bridge_channel_enquiries e
          join bridge_titles b on b.id = e.title_id
          left join bridge_profiles p on p.user_id = e.enquirer_user_id
          order by (e.status <> 'closed') desc, e.created_at desc limit 200
        `,
      ]);
      const iso = (v: string | Date) => (v instanceof Date ? v.toISOString() : String(v));
      const mapped = rows.map(mapBoardRow);
      const visible = mapped.filter((t) => !isHiddenFromChannelBoard(t));
      return {
        available: true as const,
        titles: visible,
        hiddenCount: mapped.length - visible.length,
        accessRequests: access.map((a) => ({
          userId: a.user_id, channel: a.channel, status: a.status, note: a.note,
          requestedAt: iso(a.requested_at), email: a.email, displayName: a.display_name, accountType: a.account_type,
        })),
        enquiries: enquiries.map((e) => ({
          id: e.id, titleId: e.title_id, titleName: e.title_name, channel: e.channel,
          message: e.message, status: e.status, createdAt: iso(e.created_at),
          enquirerName: e.enquirer_name, enquirerEmail: e.enquirer_email,
        })),
      };
    } catch (error) {
      if (isMissingChannelSchema(error)) {
        return { available: false as const, titles: [], hiddenCount: 0, accessRequests: [], enquiries: [] };
      }
      throw error;
    }
  });

/** Super Admin lists/unlists a title on a private channel. */
export const setChannelListing = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8),
    channel: channelSchema,
    listed: z.boolean(),
    headline: z.string().trim().max(200).optional(),
    termsNote: z.string().trim().max(1000).optional(),
    askAmountPaise: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertSuperAdmin(actor);
    const sql = await getSql();
    const [title] = await sql<{
      id: string; name: string; status: string; archived_at: string | null;
      synopsis: string; language: string; year: number | null;
      runtime_minutes: number | null; poster_key: string | null; master_key: string | null;
      owner_user_id: string; owner_email: string | null;
      rights_valid: boolean; legal_approved: boolean; qc_passed: boolean;
    }>`
      select b.id, b.name, b.status, (to_jsonb(b)->>'archived_at') as archived_at,
        b.synopsis, b.language, b.year, b.runtime_minutes, b.poster_key, b.master_key,
        b.owner_user_id, p.email as owner_email,
        exists(select 1 from bridge_rights_grants g where g.title_id = b.id and g.status = 'VALID'
          and g.languages @> jsonb_build_array(b.language)
          and g.window_start is not null and g.window_end is not null
          and g.window_start <= now() and g.window_end > now()) as rights_valid,
        exists(select 1 from bridge_legal_cases lc
          join bridge_rights_grants g on g.id::text = lc.evidence->0->>'grantId'
          where lc.title_id = b.id and lc.status = 'APPROVED' and g.title_id = b.id
            and g.status = 'VALID' and g.languages @> jsonb_build_array(b.language) and g.window_start is not null and g.window_end is not null
            and g.window_start <= now() and g.window_end > now()) as legal_approved,
        exists(select 1 from bridge_qc_cases q where q.title_id = b.id and q.status = 'PASSED'
          and q.reviewer_findings->0->>'masterKey' = b.master_key
          and q.reviewer_findings->0->>'posterKey' = b.poster_key
          and not exists(select 1 from bridge_qc_cases q2 where q2.title_id = b.id
            and q2.created_at > q.created_at)) as qc_passed
      from bridge_titles b
      left join bridge_profiles p on p.user_id = b.owner_user_id
      where b.id = ${data.titleId} limit 1
    `;
    if (!title) throw new Error("Title not found");
    if (data.listed) {
      // Fail closed on canonical evidence, not the LICENSING_READY label:
      // test/archived/draft/in-review, incomplete packages and titles
      // without VALID rights + legal approval + QC pass cannot be listed
      // to Buyers/Investors. Unlisting is always allowed.
      const eligibility = channelEligibility(
        {
          name: title.name, status: title.status, archivedAt: title.archived_at,
          synopsis: title.synopsis, language: title.language, year: title.year,
          runtimeMinutes: title.runtime_minutes, posterKey: title.poster_key, masterKey: title.master_key,
        },
        { rightsValid: title.rights_valid, legalApproved: title.legal_approved, qcPassed: title.qc_passed },
      );
      if (!eligibility.eligible)
        throw new Error(`Not channel-eligible: ${eligibility.blockers.join("; ")}`);
    }
    try {
      await sql`
        insert into bridge_channel_listings
          (title_id, channel, status, headline, terms_note, ask_amount_paise, listed_by, listed_at, unlisted_at)
        values (
          ${data.titleId}, ${data.channel}, ${data.listed ? "listed" : "unlisted"},
          ${data.headline?.trim() || null}, ${data.termsNote?.trim() || null}, ${data.askAmountPaise ?? null},
          ${actor.userId}, ${data.listed ? new Date() : null}, ${data.listed ? null : new Date()}
        )
        on conflict (title_id, channel) do update set
          status = excluded.status,
          headline = excluded.headline,
          terms_note = excluded.terms_note,
          ask_amount_paise = excluded.ask_amount_paise,
          listed_by = excluded.listed_by,
          listed_at = case when excluded.status = 'listed' then now() else bridge_channel_listings.listed_at end,
          unlisted_at = case when excluded.status = 'unlisted' then now() else null end,
          updated_at = now()
      `;
    } catch (error) {
      if (isMissingChannelSchema(error)) throw new Error("Channel listings are not enabled yet (migration pending).", { cause: error });
      throw error;
    }
    await writeAudit({
      actorUserId: actor.userId,
      action: data.listed ? "channel.listed" : "channel.unlisted",
      entityType: "bridge_title",
      entityId: data.titleId,
      metadata: { channel: data.channel },
    });
    if (title.owner_user_id !== actor.userId) {
      await notifyUser(sql, {
        recipientUserId: title.owner_user_id,
        eventKey: `channel:${data.titleId}:${data.channel}:${data.listed ? "listed" : "unlisted"}:${Date.now()}`,
        category: "CHANNEL LISTING",
        title: data.listed
          ? `${title.name} listed privately to ${data.channel === "buyer" ? "approved buyers" : "approved investors"}`
          : `${title.name} removed from the ${data.channel} private listing`,
        message: data.listed
          ? "Your film is now being shown to the right audience. Enquiries will appear in your notifications."
          : "Your film listing has been updated. See your dashboard for the current status.",
        targetPath: "/creator",
        sourceId: data.titleId,
      });
      await mailBestEffort(
        title.owner_email,
        data.listed
          ? `${title.name} listed privately to ${data.channel === "buyer" ? "approved buyers" : "approved investors"}`
          : `${title.name} removed from the ${data.channel} private listing`,
        data.listed
          ? "Your film is now being shown to the right audience. Enquiries will appear in your Bridge notifications."
          : "Your film listing has been updated. See your Bridge dashboard for the current status.",
      );
    }
    return { titleId: data.titleId, channel: data.channel, listed: data.listed };
  });

async function ownAccessStatus(sql: Sql, userId: string, channel: Channel): Promise<ChannelAccessStatus> {
  const rows = await sql<{ status: ChannelAccessStatus }>`
    select status from bridge_channel_access where user_id = ${userId} and channel = ${channel} limit 1
  `;
  return rows[0]?.status ?? "none";
}

/** Buyer/investor private catalogue. Approved accounts of that channel only. */
export const listPrivateListings = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ channel: channelSchema }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    try {
      const accessStatus = await ownAccessStatus(sql, actor.userId, data.channel);
      if (!canViewPrivateListing(actor.accountType, actor.internalRole, data.channel, accessStatus)) {
        return { available: true as const, accessStatus, listings: [] };
      }
      const rows = await sql<{
        id: string; name: string; synopsis: string; language: string;
        year: number | null; runtime_minutes: number | null; status: string;
        headline: string | null; terms_note: string | null;
        ask_amount_paise: number | string | null;
        poster_key: string | null; master_key: string | null; archived_at: string | null;
        rights_valid: boolean; legal_approved: boolean; qc_passed: boolean;
      }>`
        select b.id, b.name, b.synopsis, b.language, b.year, b.runtime_minutes, b.status,
          b.poster_key, b.master_key, (to_jsonb(b)->>'archived_at') as archived_at,
          l.headline, l.terms_note, l.ask_amount_paise,
          exists(select 1 from bridge_rights_grants g where g.title_id = b.id and g.status = 'VALID'
      and g.languages @> jsonb_build_array(b.language)
      and g.window_start is not null and g.window_end is not null
      and g.window_start <= now() and g.window_end > now()) as rights_valid,
          exists(select 1 from bridge_legal_cases lc
      join bridge_rights_grants g on g.id::text = lc.evidence->0->>'grantId'
      where lc.title_id = b.id and lc.status = 'APPROVED' and g.title_id = b.id
        and g.status = 'VALID' and g.languages @> jsonb_build_array(b.language) and g.window_start is not null and g.window_end is not null
        and g.window_start <= now() and g.window_end > now()) as legal_approved,
          exists(select 1 from bridge_qc_cases q where q.title_id = b.id and q.status = 'PASSED'
      and q.reviewer_findings->0->>'masterKey' = b.master_key
      and q.reviewer_findings->0->>'posterKey' = b.poster_key
      and not exists(select 1 from bridge_qc_cases q2 where q2.title_id = b.id
        and q2.created_at > q.created_at)) as qc_passed
        from bridge_channel_listings l
        join bridge_titles b on b.id = l.title_id
        where l.channel = ${data.channel} and l.status = 'listed'
          and (
            ${Boolean(actor.internalRole)}
            or not exists (
              select 1 from bridge_title_audience_maps m
              where m.title_id = b.id and m.channel = ${data.channel} and m.status = 'active'
                and m.audience_scope = 'account'
            )
            or exists (
              select 1 from bridge_title_audience_maps m
              where m.title_id = b.id and m.channel = ${data.channel} and m.status = 'active'
                and (m.audience_scope = 'all_approved' or m.user_id = ${actor.userId})
            )
          )
        order by l.listed_at desc nulls last, b.updated_at desc limit 200
      `;
      return {
        available: true as const,
        accessStatus,
        // Already-listed rows that no longer meet eligibility (test,
        // archived, status regressed, gates lost) disappear fail-closed.
        listings: rows.filter((row) => channelEligibility(
          {
            name: row.name, status: row.status, archivedAt: row.archived_at,
            synopsis: row.synopsis, language: row.language, year: row.year,
            runtimeMinutes: row.runtime_minutes, posterKey: row.poster_key, masterKey: row.master_key,
          },
          { rightsValid: row.rights_valid, legalApproved: row.legal_approved, qcPassed: row.qc_passed },
        ).eligible).map((row) => ({
          titleId: row.id,
          name: row.name,
          synopsis: row.synopsis,
          language: row.language,
          year: row.year,
          runtimeMinutes: row.runtime_minutes,
          status: row.status,
          headline: row.headline,
          termsNote: row.terms_note,
          askAmountPaise: row.ask_amount_paise == null ? null : Number(row.ask_amount_paise),
          badge: channelBadge({
            rightsValid: row.rights_valid, legalApproved: row.legal_approved, qcPassed: row.qc_passed,
          }),
        })),
      };
    } catch (error) {
      if (isMissingChannelSchema(error)) return { available: false as const, accessStatus: "none" as ChannelAccessStatus, listings: [] };
      throw error;
    }
  });

/** Buyer/investor requests access to a private channel. */
export const requestChannelAccess = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ channel: channelSchema, note: z.string().trim().max(1000).optional() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || actor.accountType !== data.channel) {
      throw new Error(`Only ${data.channel} accounts can request ${data.channel} channel access`);
    }
    const sql = await getSql();
    try {
      const current = await ownAccessStatus(sql, actor.userId, data.channel);
      if (current === "approved") return { channel: data.channel, status: "approved" as const };
      await sql`
        insert into bridge_channel_access (user_id, channel, status, note)
        values (${actor.userId}, ${data.channel}, 'pending', ${data.note ?? null})
        on conflict (user_id, channel) do update set
          status = 'pending', note = excluded.note, requested_at = now(),
          decided_by = null, decided_at = null, updated_at = now()
      `;
    } catch (error) {
      if (isMissingChannelSchema(error)) throw new Error("Private channel access is not enabled yet (migration pending).", { cause: error });
      throw error;
    }
    await writeAudit({
      actorUserId: actor.userId, action: "channel.access_requested",
      entityType: "bridge_profile", entityId: actor.userId, metadata: { channel: data.channel },
    });
    for (const admin of await superAdmins(sql)) {
      await mailBestEffort(
        admin.email,
        `Bridge ${data.channel} access request: ${actor.displayName}`,
        `${actor.displayName} (${actor.email}) requested access to the private ${data.channel} listings.\nApprove or reject it in Bridge Super Admin.`,
      );
    }
    return { channel: data.channel, status: "pending" as const };
  });

/** Super Admin approves/rejects channel access. */
export const decideChannelAccess = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    userId: z.string().min(1),
    channel: channelSchema,
    decision: z.enum(["approved", "rejected"]),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertSuperAdmin(actor);
    const sql = await getSql();
    let updated: { user_id: string }[];
    try {
      updated = await sql<{ user_id: string }>`
        update bridge_channel_access
        set status = ${data.decision}, decided_by = ${actor.userId}, decided_at = now(), updated_at = now()
        where user_id = ${data.userId} and channel = ${data.channel}
        returning user_id
      `;
    } catch (error) {
      if (isMissingChannelSchema(error)) throw new Error("Channel access is not enabled yet (migration pending).", { cause: error });
      throw error;
    }
    if (!updated[0]) throw new Error("Access request not found");
    await writeAudit({
      actorUserId: actor.userId, action: `channel.access_${data.decision}`,
      entityType: "bridge_profile", entityId: data.userId, metadata: { channel: data.channel },
    });
    await notifyUser(sql, {
      recipientUserId: data.userId,
      eventKey: `channel-access:${data.userId}:${data.channel}:${data.decision}:${Date.now()}`,
      category: "CHANNEL ACCESS",
      title: data.decision === "approved"
        ? `Private ${data.channel} listings access approved`
        : `Private ${data.channel} listings access not approved`,
      message: data.decision === "approved"
        ? "You can now see private listings in your dashboard and send enquiries."
        : "Bridge has not approved private listing access for this account yet. Contact Bridge for details.",
      targetPath: data.channel === "buyer" ? "/buyer" : "/investor",
      sourceId: data.userId,
      sourceType: "bridge_profile",
    });
    const [profile] = await sql<{ email: string }>`
      select email from bridge_profiles where user_id = ${data.userId} limit 1
    `;
    await mailBestEffort(
      profile?.email,
      `Crayons Bridge private ${data.channel} access ${data.decision}`,
      data.decision === "approved"
        ? "Your access to private Bridge listings is approved. Sign in to your dashboard to view them."
        : "Your private listing access request was not approved. Contact Bridge for details.",
    );
    return { userId: data.userId, channel: data.channel, status: data.decision };
  });

/** Approved buyer/investor enquiry; notifies Super Admin + owner. */
export const submitChannelEnquiry = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8),
    channel: channelSchema,
    message: z.string().trim().min(4).max(2000),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    let enquiryId: string;
    let title: { name: string; owner_user_id: string; owner_email: string | null };
    try {
      const accessStatus = await ownAccessStatus(sql, actor.userId, data.channel);
      if (!canViewPrivateListing(actor.accountType, actor.internalRole, data.channel, accessStatus)) {
        throw new Error("Approved channel access required");
      }
      const [listed] = await sql<{
        name: string; status: string; archived_at: string | null; listing_id: string | null;
        synopsis: string; language: string; year: number | null;
        runtime_minutes: number | null; poster_key: string | null; master_key: string | null;
        owner_user_id: string; owner_email: string | null;
        rights_valid: boolean; legal_approved: boolean; qc_passed: boolean;
      }>`
        select b.name, b.status, (to_jsonb(b)->>'archived_at') as archived_at, l.id as listing_id,
          b.synopsis, b.language, b.year, b.runtime_minutes, b.poster_key, b.master_key,
          b.owner_user_id, p.email as owner_email,
          exists(select 1 from bridge_rights_grants g where g.title_id = b.id and g.status = 'VALID'
            and g.languages @> jsonb_build_array(b.language)
            and g.window_start is not null and g.window_end is not null
            and g.window_start <= now() and g.window_end > now()) as rights_valid,
          exists(select 1 from bridge_legal_cases lc
            join bridge_rights_grants g on g.id::text = lc.evidence->0->>'grantId'
            where lc.title_id = b.id and lc.status = 'APPROVED' and g.title_id = b.id
              and g.status = 'VALID' and g.languages @> jsonb_build_array(b.language) and g.window_start is not null and g.window_end is not null
              and g.window_start <= now() and g.window_end > now()) as legal_approved,
          exists(select 1 from bridge_qc_cases q where q.title_id = b.id and q.status = 'PASSED'
            and q.reviewer_findings->0->>'masterKey' = b.master_key
            and q.reviewer_findings->0->>'posterKey' = b.poster_key
            and not exists(select 1 from bridge_qc_cases q2 where q2.title_id = b.id
              and q2.created_at > q.created_at)) as qc_passed
        from bridge_titles b
        left join bridge_channel_listings l
          on l.title_id = b.id and l.channel = ${data.channel} and l.status = 'listed'
        left join bridge_profiles p on p.user_id = b.owner_user_id
        where b.id = ${data.titleId}
          and (
            l.id is not null
            or exists (
              select 1 from bridge_title_audience_maps m
              where m.title_id = b.id and m.channel = ${data.channel} and m.status = 'active'
                and (m.audience_scope = 'all_approved' or m.user_id = ${actor.userId})
            )
          )
        limit 1
      `;
      if (!listed) throw new Error("This title is not listed on that channel");
      if (isHiddenFromChannelBoard({ name: listed.name, archivedAt: listed.archived_at }))
        throw new Error("This title is not listed on that channel");
      if (listed.listing_id) {
        // Channel-listing enquiries need current eligibility; privately
        // mapped story/concept enquiries keep their own workflow.
        const eligibility = channelEligibility(
          {
            name: listed.name, status: listed.status, archivedAt: listed.archived_at,
            synopsis: listed.synopsis, language: listed.language, year: listed.year,
            runtimeMinutes: listed.runtime_minutes, posterKey: listed.poster_key, masterKey: listed.master_key,
          },
          { rightsValid: listed.rights_valid, legalApproved: listed.legal_approved, qcPassed: listed.qc_passed },
        );
        if (!eligibility.eligible) throw new Error("This title is not listed on that channel");
      }
      title = listed;
      const [row] = await sql<{ id: string }>`
        insert into bridge_channel_enquiries (title_id, channel, enquirer_user_id, message)
        values (${data.titleId}, ${data.channel}, ${actor.userId}, ${data.message})
        returning id
      `;
      enquiryId = row.id;
    } catch (error) {
      if (isMissingChannelSchema(error)) throw new Error("Private channel enquiries are not enabled yet (migration pending).", { cause: error });
      throw error;
    }
    await writeAudit({
      actorUserId: actor.userId, action: "channel.enquiry_created",
      entityType: "bridge_title", entityId: data.titleId,
      metadata: { channel: data.channel, enquiryId },
    });
    const subject = `${data.channel === "buyer" ? "Buyer" : "Investor"} enquiry: ${title.name}`;
    const body = `${actor.displayName} (${actor.email}) enquired about "${title.name}" on the private ${data.channel} channel.\n\n${data.message}`;
    for (const admin of await superAdmins(sql)) await mailBestEffort(admin.email, subject, body);
    if (title.owner_user_id !== actor.userId) {
      // Bridge-mediated: owner sees that an enquiry arrived, never the
      // enquirer's identity or message. Super Admin introduces explicitly.
      const ownerMessage = `A ${data.channel} enquired about "${title.name}" through Crayons Bridge. Bridge will follow up with you directly.`;
      await notifyUser(sql, {
        recipientUserId: title.owner_user_id,
        eventKey: `channel-enquiry:${enquiryId}`,
        category: "CHANNEL ENQUIRY",
        title: subject,
        message: ownerMessage,
        targetPath: "/creator",
        sourceId: data.titleId,
      });
      await mailBestEffort(title.owner_email, subject, ownerMessage);
    }
    return { enquiryId };
  });

/** Creator/Studio/owner: where each of my films is listed + enquiries. */
export const listOwnChannelStatus = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole || !["independent_creator", "studio"].includes(actor.accountType)) {
      throw new Error("Creator or studio account required");
    }
    const sql = await getSql();
    try {
      const rows = await sql<BoardRow>`
        select b.id, b.name, b.status, b.language, b.year, b.runtime_minutes, b.synopsis,
          b.poster_key, b.master_key, b.owner_user_id, b.owner_account_type, b.updated_at,
          null as owner_name, null as owner_email,
          exists(select 1 from bridge_rights_grants g where g.title_id = b.id and g.status = 'VALID'
      and g.languages @> jsonb_build_array(b.language)
      and g.window_start is not null and g.window_end is not null
      and g.window_start <= now() and g.window_end > now()) as rights_valid,
          exists(select 1 from bridge_legal_cases lc
      join bridge_rights_grants g on g.id::text = lc.evidence->0->>'grantId'
      where lc.title_id = b.id and lc.status = 'APPROVED' and g.title_id = b.id
        and g.status = 'VALID' and g.languages @> jsonb_build_array(b.language) and g.window_start is not null and g.window_end is not null
        and g.window_start <= now() and g.window_end > now()) as legal_approved,
          exists(select 1 from bridge_qc_cases q where q.title_id = b.id and q.status = 'PASSED'
      and q.reviewer_findings->0->>'masterKey' = b.master_key
      and q.reviewer_findings->0->>'posterKey' = b.poster_key
      and not exists(select 1 from bridge_qc_cases q2 where q2.title_id = b.id
        and q2.created_at > q.created_at)) as qc_passed,
          exists(
            select 1 from bridge_loop_publications lp
            join loop_titles lt on lt.id = lp.loop_title_id
            where lp.bridge_title_id = b.id and lt.published
          ) as loop_published,
          bl.status as buyer_status, il.status as investor_status,
          bl.headline as buyer_headline, bl.terms_note as buyer_terms,
          il.headline as investor_headline, il.terms_note as investor_terms,
          il.ask_amount_paise as investor_ask_paise,
          (select count(*) from bridge_channel_enquiries e where e.title_id = b.id) as enquiry_count,
          intake.buyer_channels as buyer_channels,
          (to_jsonb(b)->>'archived_at') as archived_at
        from bridge_titles b
        left join bridge_channel_listings bl on bl.title_id = b.id and bl.channel = 'buyer'
        left join bridge_channel_listings il on il.title_id = b.id and il.channel = 'investor'
        left join bridge_title_submission_intake intake on intake.title_id = b.id
        where b.owner_user_id = ${actor.userId}
          or (${actor.accountType} = 'studio' and b.owner_account_type = 'studio'
              and b.owner_organization_id = ${actor.organizationId ?? null})
        order by b.updated_at desc limit 200
      `;
      return { available: true as const, titles: rows.map(mapBoardRow) };
    } catch (error) {
      if (isMissingChannelSchema(error)) return { available: false as const, titles: [] };
      throw error;
    }
  });

/** Super Admin moves an enquiry out of `new` so queues clear. */
export const setChannelEnquiryStatus = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    enquiryId: z.string().uuid(),
    status: z.enum(["acknowledged", "closed"]),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertSuperAdmin(actor);
    const sql = await getSql();
    let updated: { id: string; title_id: string }[];
    try {
      updated = await sql<{ id: string; title_id: string }>`
        update bridge_channel_enquiries
        set status = ${data.status}, updated_at = now()
        where id = ${data.enquiryId}
        returning id, title_id
      `;
    } catch (error) {
      if (isMissingChannelSchema(error)) throw new Error("Channel enquiries are not enabled yet (migration pending).", { cause: error });
      throw error;
    }
    if (!updated[0]) throw new Error("Enquiry not found");
    await writeAudit({
      actorUserId: actor.userId, action: `channel.enquiry_${data.status}`,
      entityType: "bridge_title", entityId: updated[0].title_id,
      metadata: { enquiryId: data.enquiryId },
    });
    return { enquiryId: data.enquiryId, status: data.status };
  });
