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
