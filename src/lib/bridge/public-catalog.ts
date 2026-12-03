import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { assertPermission } from "./rbac";

export type PublicBridgeFilm = {
  id: string;
  slug: string;
  name: string;
  synopsis: string;
  language: string;
  year: number | null;
  runtime_minutes: number | null;
  content_type: string;
  country_of_origin: string | null;
  genres: string[];
};

const PUBLIC_VISIBILITY_SQL = `
  t.status in ('LIVE_FOR_BUYERS', 'IN_NEGOTIATION', 'LICENSED', 'DELIVERED')
  and t.merged_into_title_id is null
  and public.bridge_public_catalogue_visibility(t.id) is true
  and exists (
    select 1 from bridge_qc_cases q
    where q.title_id=t.id and q.status='PASSED'
      and q.reviewer_findings->0->>'masterKey'=t.master_key
      and q.reviewer_findings->0->>'posterKey'=t.poster_key
  )
  and exists (
    select 1 from bridge_rights_grants rg
    join bridge_legal_cases lc
      on lc.title_id=rg.title_id and lc.rights_grant_id=rg.id and lc.status='APPROVED'
    where rg.title_id=t.id and rg.status='VALID'
      and rg.window_start is not null and rg.window_end is not null
      and rg.window_start<=now() and rg.window_end>=now()
      and jsonb_typeof(rg.territories)='array' and jsonb_array_length(rg.territories)>0
      and jsonb_typeof(rg.languages)='array' and rg.languages @> jsonb_build_array(t.language)
      and jsonb_typeof(rg.media)='array' and jsonb_array_length(rg.media)>0
  )
  and exists (
    select 1 from bridge_title_gate_certifications g
    where g.title_id=t.id and g.ott_preparation_status='READY'
      and g.packaging_status='COMPLETE' and g.curation_status='APPROVED'
      and g.delivery_status='READY'
  )
`;

export const listPublicBridgeFilms = createServerFn({ method: "GET" }).handler(async () => {
  const sql = await getSql();
  return sql<PublicBridgeFilm>`
    select
      t.id,t.slug,t.name,t.synopsis,t.language,t.year,t.runtime_minutes,
      t.content_type,t.country_of_origin,
      case when jsonb_typeof(t.genres)='array' then
        (select coalesce(jsonb_agg(value),'[]'::jsonb) from jsonb_array_elements_text(t.genres) as value)
      else '[]'::jsonb end as genres
    from bridge_titles t
    where ${PUBLIC_VISIBILITY_SQL}
    order by t.year desc nulls last,t.name asc
    limit 100
  `;
});

export const getPublicBridgeFilm = createServerFn({ method: "GET" })
  .validator(z.object({ slug: z.string().min(1).max(160) }))
  .handler(async ({ data }) => {
    const sql = await getSql();
    const rows = await sql<PublicBridgeFilm>`
      select
        t.id,t.slug,t.name,t.synopsis,t.language,t.year,t.runtime_minutes,
        t.content_type,t.country_of_origin,
        case when jsonb_typeof(t.genres)='array' then
          (select coalesce(jsonb_agg(value),'[]'::jsonb) from jsonb_array_elements_text(t.genres) as value)
        else '[]'::jsonb end as genres
      from bridge_titles t
      where t.slug=${data.slug} and ${PUBLIC_VISIBILITY_SQL}
      limit 1
    `;
    return rows[0] ?? null;
  });

export const submitCatalogueBuyerEnquiry = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8).max(128),
    contactName: z.string().trim().min(2).max(120),
    companyName: z.string().trim().min(2).max(160),
    country: z.string().trim().min(2).max(80),
    phone: z.string().trim().max(40).optional(),
    message: z.string().trim().min(10).max(3000),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertPermission(actor, "title.read_catalog");
    if (actor.accountType !== "buyer" || actor.internalRole) throw new Error("Verified buyer account required");
    const sql = await getSql();
    const rows = await sql<{id:string;name:string}>`
      select t.id,t.name from bridge_titles t
      where t.id=${data.titleId} and ${PUBLIC_VISIBILITY_SQL}
      limit 1
    `;
    const title = rows[0];
    if (!title) throw new Error("Title is not currently eligible for buyer enquiry");
    const duplicate = await sql<{ id: string }>`
      select id
      from public.bridge_business_enquiries
      where submitter_user_id = ${actor.userId}
        and source = 'PUBLIC_FILM_CATALOGUE'
        and message like ${'Title: ' + title.name + ' [' + title.id + ']%'}
        and created_at > now() - interval '10 minutes'
      order by created_at desc
      limit 1
    `;
    if (duplicate[0]) return { accepted: true as const, enquiryId: duplicate[0].id, duplicate: true as const };
    const id = `film-enquiry-${crypto.randomUUID()}`;
    const message = `Title: ${title.name} [${title.id}]\nBuyer: ${actor.displayName} <${actor.email}>\n\n${data.message}`;
    await sql`
      insert into bridge_business_enquiries (
        id,category,contact_name,email,company_name,phone,country,message,
        source,status,submitter_user_id,created_at,updated_at
      ) values (
        ${id},'BUYER',${data.contactName},${actor.email},${data.companyName},
        ${data.phone ?? null},${data.country},${message},
        'PUBLIC_FILM_CATALOGUE','NEW',${actor.userId},now(),now()
      )
    `;
    return { accepted:true as const,enquiryId:id,duplicate:false as const };
  });

/** Existing expiring buyer/title grants gate screeners; this function never creates or extends grants. */
export const getAuthorizedScreener = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId:z.string().min(8).max(128) }))
  .handler(async ({ context,data }) => {
    assertNotDevUser(context.userId);
    const actor=await requireVerifiedActor(context.userId);
    assertPermission(actor,"title.read_catalog");
    if(actor.accountType!=="buyer" || actor.internalRole) throw new Error("Verified buyer account required");
    const sql=await getSql();
    const rows=await sql<{s3_key:string;content_type:string;byte_size:number|string;title_name:string}>`
      select a.s3_key,a.content_type,a.byte_size,t.name as title_name
      from bridge_titles t
      join bridge_buyer_title_access x
        on x.title_id=t.id and x.buyer_user_id=${actor.userId}
       and x.revoked_at is null and (x.expires_at is null or x.expires_at>now())
      join bridge_assets a on a.title_id=t.id and a.kind='screener'
       and a.byte_size>0 and a.content_type in ('video/mp4','video/webm')
       and a.storage_business_state='ACTIVE' and a.restore_state='READY'
       and not a.legal_hold and not a.commercial_hold
      where t.id=${data.titleId} and ${PUBLIC_VISIBILITY_SQL}
      limit 1
    `;
    const asset=rows[0];
    if(!asset) return {authorized:false as const};
    const {signDownload}=await import("./oci-object-storage.server");
    const signed=await signDownload({key:asset.s3_key,expiresIn:120});
    return {authorized:true as const,titleName:asset.title_name,url:signed.url,expiresIn:120};
  });
