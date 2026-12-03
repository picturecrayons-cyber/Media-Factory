import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { fetchObjectResponse } from "@/lib/bridge/oci-object-storage.server";

const MAX_BYTES=20*1024*1024;
const TYPES=new Set(["image/jpeg","image/png","image/webp","image/avif"]);

export const Route=createFileRoute("/api/catalogue/poster")({
  server:{handlers:{
    GET:async({request})=>{
      const titleId=new URL(request.url).searchParams.get("titleId");
      if(!titleId||titleId.length>128) return new Response(null,{status:400});
      const sql=await getSql();
      const rows=await sql<{key:string;contentType:string;byteSize:number|string}>`
        select a.s3_key as key,a.content_type as "contentType",a.byte_size as "byteSize"
        from bridge_titles t
        join bridge_assets a on a.title_id=t.id and a.s3_key=t.poster_key
          and a.kind in ('poster','poster_vertical')
          and a.byte_size>0 and a.byte_size<=${MAX_BYTES}
          and a.content_type in ('image/jpeg','image/png','image/webp','image/avif')
          and a.storage_business_state='ACTIVE' and a.restore_state='READY'
          and not a.legal_hold and not a.commercial_hold
        where t.id=${titleId}
          and t.status in ('LIVE_FOR_BUYERS','IN_NEGOTIATION','LICENSED','DELIVERED')
          and t.merged_into_title_id is null
          and public.bridge_public_catalogue_visibility(t.id) is true
          and exists(select 1 from bridge_qc_cases q where q.title_id=t.id and q.status='PASSED'
            and q.reviewer_findings->0->>'masterKey'=t.master_key
            and q.reviewer_findings->0->>'posterKey'=t.poster_key)
          and exists (
            select 1 from bridge_rights_grants rg
            join bridge_legal_cases lc
              on lc.title_id=rg.title_id
             and lc.rights_grant_id=rg.id
             and lc.status='APPROVED'
            where rg.title_id=t.id and rg.status='VALID'
              and rg.window_start is not null and rg.window_end is not null
              and rg.window_start<=now() and rg.window_end>=now()
              and jsonb_typeof(rg.territories)='array'
              and jsonb_array_length(rg.territories)>0
              and jsonb_typeof(rg.languages)='array'
              and rg.languages @> jsonb_build_array(t.language)
              and jsonb_typeof(rg.media)='array'
              and jsonb_array_length(rg.media)>0
          )
          and exists (
            select 1 from bridge_title_gate_certifications g
            where g.title_id=t.id
              and g.ott_preparation_status='READY'
              and g.packaging_status='COMPLETE'
              and g.curation_status='APPROVED'
              and g.delivery_status='READY'
          )
          and exists (
            select 1 from bridge_destination_packages dp
            where dp.title_id=t.id
              and dp.readiness_state in ('READY','AUTHORIZED','DELIVERED')
          )
        limit 1
      `;
      const asset=rows[0];
      if(!asset) return new Response(null,{status:404});
      const upstream=await fetchObjectResponse(asset.key);
      if(!upstream.ok||!upstream.body) {
        await upstream.body?.cancel();
        return new Response(null,{status:502});
      }
      const type=(upstream.headers.get("content-type")??"").split(";")[0].trim().toLowerCase();
      const size=Number(upstream.headers.get("content-length")??"");
      if(!TYPES.has(type)||type!==asset.contentType||size!==Number(asset.byteSize)) {
        await upstream.body.cancel();
        return new Response(null,{status:502});
      }
      return new Response(upstream.body,{status:200,headers:{
        "Content-Type":type,"Content-Length":String(size),
        "Cache-Control":"public, max-age=300, stale-while-revalidate=60",
        "Cross-Origin-Resource-Policy":"same-origin","X-Content-Type-Options":"nosniff",
      }});
    }
  }}
});
