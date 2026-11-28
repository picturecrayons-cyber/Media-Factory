import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getSql } from "@/lib/db";
import { authMiddleware } from "@/lib/auth/middleware";
import type { LoopTitle, ConsumerEntitlement } from "./types";
type CatalogRow = {
 id:string; bridge_title_id:string|null; slug:string|null; title:string; synopsis:string|null;
 language:string|null; genres:string[]|null; runtime_minutes:number|null; release_year:number|null;
 age_rating:string|null; access_tier:string; price_paise:number; poster_url:string|null;
 backdrop_url:string|null; trailer_url:string|null; status:string; is_listed:boolean;
 is_published:boolean; authorization_status:string; window_start:string|Date|null; window_end:string|Date|null;
};
function mapCatalogRow(r:CatalogRow):LoopTitle {
 return {id:r.id,bridgeTitleId:r.bridge_title_id,slug:r.slug||r.id,title:r.title,
 synopsis:r.synopsis||"",description:r.synopsis||"",contentType:"Film",language:r.language||"Malayalam",
 year:r.release_year,durationMinutes:r.runtime_minutes,posterPath:r.poster_url,backdropPath:r.backdrop_url||r.poster_url,
 playbackPath:null,maturityRating:r.age_rating||"U",genres:r.genres||[],
 accessTier:(r.access_tier as "FREE"|"SVOD"|"TVOD")||"TVOD",
 tvodRentalPrice:Number(r.price_paise||0)/100,tvodPurchasePrice:Number(r.price_paise||0)/100,
 featured:false,published:Boolean(r.is_published),authorizationStatus:r.authorization_status,
 windowStart:r.window_start?new Date(r.window_start).toISOString():null,
 windowEnd:r.window_end?new Date(r.window_end).toISOString():null,publicationStatus:r.status};
}
/** Public catalogue: Bridge-authorized Coming Soon and Published metadata only. */
export const getLoopCatalog=createServerFn({method:"GET"})
 .validator(z.object({genre:z.string().optional(),language:z.string().optional(),query:z.string().optional(),kidsOnly:z.boolean().optional()}).optional())
 .handler(async({data})=>{
  const sql=await getSql();
  const rows=await sql<CatalogRow>`
   select l.id,l.bridge_title_id,l.slug,l.title,l.synopsis,l.language,l.genres,l.runtime_minutes,
    l.release_year,l.age_rating,l.access_tier,l.price_paise,l.poster_url,l.backdrop_url,l.trailer_url,
    l.status,l.is_listed,l.is_published,p.authorization_status,p.window_start,p.window_end
   from loop_titles l join bridge_loop_publications p on p.loop_title_id=l.id
   where p.destination='CRAYONS_LOOP' and p.authorization_status='AUTHORIZED'
    and l.is_published=true and l.is_listed=true and l.status in ('COMING_SOON','PUBLISHED')
    and (p.window_start is null or p.window_start<=now()) and (p.window_end is null or p.window_end>=now())
   order by l.created_at desc limit 100
  `;
  let titles=rows.map(mapCatalogRow);
  if(data?.kidsOnly)titles=titles.filter(t=>t.maturityRating==="U");
  if(data?.genre){const g=data.genre.toLowerCase();titles=titles.filter(t=>t.genres.some(v=>v.toLowerCase().includes(g)));}
  if(data?.language){const lang=data.language.toLowerCase();titles=titles.filter(t=>t.language.toLowerCase()===lang);}
  if(data?.query){const q=data.query.toLowerCase().trim();titles=titles.filter(t=>t.title.toLowerCase().includes(q)||t.synopsis.toLowerCase().includes(q)||t.genres.some(v=>v.toLowerCase().includes(q)));}
  const rails=[
   {id:"coming-soon",title:"Coming Soon",description:"Announced titles from Bridge",titles:titles.filter(t=>t.publicationStatus==="COMING_SOON")},
   {id:"premieres",title:"Now Available",description:"Authorized Loop releases",titles:titles.filter(t=>t.publicationStatus==="PUBLISHED")}
  ].filter(r=>r.titles.length>0);
  return {heroTitle:titles[0]||null,titles,rails,totalCount:titles.length};
 });
/** Details expose metadata only. No playback pointer is ever returned. */
export const getLoopTitleDetails=createServerFn({method:"GET"})
 .validator(z.object({slugOrId:z.string().min(1)}))
 .handler(async({data})=>{
  const sql=await getSql();
  const rows=await sql<CatalogRow>`
   select l.id,l.bridge_title_id,l.slug,l.title,l.synopsis,l.language,l.genres,l.runtime_minutes,
    l.release_year,l.age_rating,l.access_tier,l.price_paise,l.poster_url,l.backdrop_url,l.trailer_url,
    l.status,l.is_listed,l.is_published,p.authorization_status,p.window_start,p.window_end
   from loop_titles l join bridge_loop_publications p on p.loop_title_id=l.id
   where (l.id=${data.slugOrId} or l.slug=${data.slugOrId})
    and p.destination='CRAYONS_LOOP' and p.authorization_status='AUTHORIZED'
    and l.is_listed=true and l.is_published=true and l.status in ('COMING_SOON','PUBLISHED')
    and (p.window_start is null or p.window_start<=now()) and (p.window_end is null or p.window_end>=now())
   limit 1
  `;
  if(!rows[0])throw new Error("Title not found or not currently authorized for Loop.");
  return {title:mapCatalogRow(rows[0]),related:[]};
 });
/** Entitlement is checked only after publication is fully Published and active. */
export const checkPlaybackEntitlement=createServerFn({method:"GET"})
 .middleware([authMiddleware]).validator(z.object({loopTitleId:z.string().min(1)}))
 .handler(async({context,data}):Promise<ConsumerEntitlement>=>{
  const sql=await getSql();
  const rows=await sql<{id:string;access_tier:string}>`
   select l.id,l.access_tier from loop_titles l join bridge_loop_publications p on p.loop_title_id=l.id
   where l.id=${data.loopTitleId} and p.destination='CRAYONS_LOOP' and p.authorization_status='AUTHORIZED'
    and l.status='PUBLISHED' and l.is_listed=true and l.is_published=true
    and (p.window_start is null or p.window_start<=now()) and (p.window_end is null or p.window_end>=now())
   limit 1
  `;
  const title=rows[0];
  if(!title)return {loopTitleId:data.loopTitleId,accessType:"TVOD_RENTAL",expiresAt:null,canPlay:false};
  if(title.access_tier==="FREE")return {loopTitleId:data.loopTitleId,accessType:"FREE",expiresAt:null,canPlay:true};
  const subs=await sql<{expires_at:string|Date|null}>`
   select expires_at from loop_subscriptions where user_id=${context.userId} and status='active'
    and (expires_at is null or expires_at>now()) limit 1
  `;
  if(subs.length&&title.access_tier==="SVOD")return {loopTitleId:data.loopTitleId,accessType:"SVOD_SUBSCRIPTION",
   expiresAt:subs[0].expires_at?new Date(subs[0].expires_at).toISOString():null,canPlay:true};
  const tvods=await sql<{access_type:string;expires_at:string|Date|null}>`
   select access_type,expires_at from loop_user_tvod_entitlements where user_id=${context.userId}
    and title_id=${data.loopTitleId} and status='ACTIVE' and (expires_at is null or expires_at>now())
   order by created_at desc limit 1
  `;
  if(tvods.length)return {loopTitleId:data.loopTitleId,accessType:tvods[0].access_type === "PURCHASE" ? "TVOD_PURCHASE" : "TVOD_RENTAL",
   expiresAt:tvods[0].expires_at?new Date(tvods[0].expires_at).toISOString():null,canPlay:true};
  return {loopTitleId:data.loopTitleId,accessType:"TVOD_RENTAL",expiresAt:null,canPlay:false};
 });
