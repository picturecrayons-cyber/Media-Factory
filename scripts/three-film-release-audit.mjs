#!/usr/bin/env node
import pg from "pg";
import { mkdir, writeFile } from "node:fs/promises";
import { RELEASE_FILMS, hasWorldwideTvodGrant, ditCopiesMatch, gate } from "./three-film-release-audit-core.mjs";

const expectedRef = process.env.BRIDGE_RELEASE_AUDIT_EXPECTED_PROJECT_REF || "jbymleftneggcgutlcqu";
const target = process.env.BRIDGE_RELEASE_AUDIT_TARGET;
const databaseUrl = process.env.DATABASE_URL || "";
if (target !== "staging") {
  console.error("BLOCKED: BRIDGE_RELEASE_AUDIT_TARGET must be exactly staging; Production is never queried.");
  process.exit(2);
}
if (!databaseUrl || !databaseUrl.includes(expectedRef)) {
  console.error("BLOCKED: DATABASE_URL must identify the explicitly approved Testing project.");
  process.exit(2);
}

const pool = new pg.Pool({ connectionString: databaseUrl, max: 1, ssl: { rejectUnauthorized: false } });
const now = new Date();
const results = [];
async function tableExists(client, name) {
  const rows = await client.query("select to_regclass($1) as relation", [`public.${name}`]);
  return Boolean(rows.rows[0]?.relation);
}
async function titleRows(client, table, ids) {
  if (!(await tableExists(client, table))) return null;
  const result = await client.query(`select * from public.${table} where title_id = any($1::text[])`, [ids]);
  return result.rows;
}
function pointerMatches(pointer, asset) {
  return Boolean(pointer && asset && (asset.s3_key === pointer ||
    (asset.id && pointer.startsWith(asset.s3_key + ".verified/") && pointer.endsWith("/" + asset.id))));
}
function add(gates, name, ok, detail, evidence = null, unknown = false) {
  gates[name] = gate(ok ? "PASS" : unknown ? "NOT VERIFIED" : "BLOCKED", detail, evidence);
}
try {
  const client = await pool.connect();
  try {
    await client.query("begin read only");
    await client.query("set local statement_timeout = '20s'");
    const ids = RELEASE_FILMS.map((film) => film.id);
    const titles = await client.query(
      "select id,name,status,language,master_key,poster_key from public.bridge_titles where id = any($1::text[])",
      [ids],
    );
    const byId = new Map(titles.rows.map((row) => [row.id, row]));
    const [assets, qc, grants, legal, certifications, packages] = await Promise.all([
      titleRows(client, "bridge_assets", ids),
      titleRows(client, "bridge_qc_cases", ids),
      titleRows(client, "bridge_rights_grants", ids),
      titleRows(client, "bridge_legal_cases", ids),
      titleRows(client, "bridge_title_gate_certifications", ids),
      titleRows(client, "bridge_destination_packages", ids),
    ]);
    const ditTables = await Promise.all(["bridge_dit_ingest_sessions","bridge_dit_ingest_files","bridge_dit_copy_verifications","bridge_dit_storage_objects"].map((t) => tableExists(client,t)));
    let ditSessions = [], ditCopies = [], ditFiles = [], ditObjects = [];
    if (ditTables.every(Boolean)) {
      ditSessions = (await client.query("select * from public.bridge_dit_ingest_sessions where title_id=any($1::text[]) order by created_at desc",[ids])).rows;
      ditCopies = (await client.query("select * from public.bridge_dit_copy_verifications where session_id=any($1::uuid[]) order by created_at desc",[ditSessions.map(x=>x.id)])).rows;
      ditFiles = (await client.query("select * from public.bridge_dit_ingest_files where session_id=any($1::uuid[])",[ditSessions.map(x=>x.id)])).rows;
      ditObjects = (await client.query("select * from public.bridge_dit_storage_objects where session_id=any($1::uuid[])",[ditSessions.map(x=>x.id)])).rows;
    }
    const pubsAvailable = await tableExists(client,"bridge_loop_publications") && await tableExists(client,"loop_titles");
    let publications = [];
    if (pubsAvailable) {
      publications = (await client.query(`
        select p.*, l.status as loop_status, l.is_listed, l.is_published, l.playback_path
        from public.bridge_loop_publications p
        join public.loop_titles l on l.id=p.loop_title_id
        where p.bridge_title_id=any($1::text[])
      `,[ids])).rows;
    }
    for (const film of RELEASE_FILMS) {
      const title = byId.get(film.id);
      const gates = {};
      if (!title) {
        add(gates,"TITLE_RECORD",false,"Canonical Bridge title record not found.");
        results.push({film:film.name,titleId:film.id,overall:"BLOCKED",gates});
        continue;
      }
      add(gates,"TITLE_RECORD",true,"Canonical title record found.",{id:title.id,status:title.status,language:title.language});
      const titleAssets=(assets||[]).filter(a=>a.title_id===film.id && Number(a.byte_size)>0);
      const master=titleAssets.find(a=>a.kind==="master" && pointerMatches(title.master_key,a));
      const artwork=titleAssets.find(a=>["poster","poster_vertical"].includes(a.kind) && pointerMatches(title.poster_key,a));
      add(gates,"MASTER_AND_ARTWORK",Boolean(master&&artwork),"Current master and artwork pointers must resolve to non-empty Bridge asset rows.",{masterAssetId:master?.id||null,artworkAssetId:artwork?.id||null});
      const qcCase=(qc||[]).filter(x=>x.title_id===film.id).find(x=>x.status==="PASSED" &&
        Array.isArray(x.reviewer_findings) && x.reviewer_findings.some(f=>f.masterKey===title.master_key&&f.posterKey===title.poster_key));
      add(gates,"QC",Boolean(qcCase),"QC must be PASSED for the exact current master and poster.",qcCase?{qcCaseId:qcCase.id,assetVersionId:qcCase.asset_version_id,reviewedAt:qcCase.reviewed_at}:null);
      const titleGrants=(grants||[]).filter(x=>x.title_id===film.id);
      const validGrant=titleGrants.find(g=>hasWorldwideTvodGrant(g,film.language,now) &&
        g.evidence?.[0]?.commercialTerms?.rightsOwnerSharePct===80 && g.evidence?.[0]?.commercialTerms?.distributorSharePct===20);
      add(gates,"RIGHTS_AND_COMMERCIAL_TERMS",Boolean(validGrant),"Requires VALID worldwide TVOD grant, matching title language, active explicit window and 80/20 terms.",validGrant?{grantId:validGrant.id,windowStart:validGrant.window_start,windowEnd:validGrant.window_end}:null);
      const legalCase=validGrant&&(legal||[]).find(x=>x.title_id===film.id && x.status==="APPROVED" &&
        (x.rights_grant_id===validGrant.id || (Array.isArray(x.evidence)&&x.evidence.some(e=>e.grantId===validGrant.id))));
      add(gates,"LEGAL",Boolean(legalCase),"Independent Legal approval must reference the exact active rights grant.",legalCase?{legalCaseId:legalCase.id,reviewedAt:legalCase.reviewed_at}:null);
      const cert=(certifications||[]).find(x=>x.title_id===film.id);
      add(gates,"OTT_PREPARATION",cert?.ott_preparation_status==="READY","OTT preparation certification must be READY.");
      add(gates,"PACKAGING",cert?.packaging_status==="COMPLETE","Consumer packaging certification must be COMPLETE.");
      add(gates,"CURATION",cert?.curation_status==="APPROVED","Editorial curation must be APPROVED.");
      add(gates,"DELIVERY",cert?.delivery_status==="READY","Final delivery certification must be READY.");
      const pkg=(packages||[]).find(x=>x.title_id===film.id && x.destination==="CRAYONS_LOOP" &&
        ["READY","AUTHORIZED","DELIVERED"].includes(String(x.readiness_state).toUpperCase()) && validGrant && x.rights_grant_id===validGrant.id);
      add(gates,"LOOP_DESTINATION_PACKAGE",Boolean(pkg),"A Loop destination package must be ready and reference the active rights grant.",pkg?{packageId:pkg.id,readinessState:pkg.readiness_state}:null);
      const publication=publications.find(x=>x.bridge_title_id===film.id);
      const publicationWindowOpen=Boolean(publication && publication.authorization_status?.toLowerCase()==="authorized" &&
        !publication.revoked_at && publication.window_start && publication.window_end &&
        new Date(publication.window_start)<=now && new Date(publication.window_end)>now &&
        publication.destination==="CRAYONS_LOOP" && (publication.exploitation_models||[]).includes("TVOD") &&
        (publication.territories||[]).some(v=>["WORLDWIDE","GLOBAL","ALL","*"].includes(String(v).toUpperCase())) &&
        (publication.languages||[]).some(v=>String(v).toUpperCase()===film.language.toUpperCase()) &&
        publication.is_listed===true && publication.is_published===true &&
        String(publication.loop_status).toLowerCase()==="approved" && Boolean(publication.playback_path) &&
        validGrant && publication.rights_grant_id===validGrant.id);
      add(gates,"BRIDGE_LOOP_PUBLICATION",publicationWindowOpen,"Loop publication must be authorized, current, worldwide TVOD, language-matched, visible and grant-bound.",publication?{authorizationStatus:publication.authorization_status,loopTitleId:publication.loop_title_id,windowStart:publication.window_start,windowEnd:publication.window_end}:null);
      const sessions=ditSessions.filter(s=>s.title_id===film.id);
      let ditResult=null;
      for (const session of sessions) {
        const copies=ditCopies.filter(c=>c.session_id===session.id);
        if (!ditCopiesMatch(session,copies)) continue;
        const files=ditFiles.filter(f=>f.session_id===session.id);
        const fileMatches=files.length===Number(session.source_file_count) && files.reduce((n,f)=>n+Number(f.byte_size),0)===Number(session.source_total_bytes);
        const objectsOk=fileMatches && files.length>0 && files.every(f=>["PRIMARY","RECOVERY"].every(type=>{
          const obj=ditObjects.find(o=>o.session_id===session.id&&o.relative_path===f.relative_path&&o.copy_type===type&&o.status==="VERIFIED"&&o.verified_at&&o.etag);
          return Boolean(obj&&obj.sha256===f.sha256&&Number(obj.byte_size)===Number(f.byte_size)&&obj.bucket_name&&obj.object_key);
        }));
        if(objectsOk){ditResult={sessionId:session.id,signedOffBy:session.signed_off_by,signedOffAt:session.signed_off_at,sourceFileCount:files.length,primaryRecoveryVerified:true};break;}
      }
      add(gates,"DIT_PRIMARY_RECOVERY",Boolean(ditResult),"Requires a signed-off session, matching Primary/Recovery manifest attestations, and VERIFIED per-file objects with matching SHA-256 and byte size.",ditResult);
      add(gates,"PAYMENT_ENTITLEMENT_PLAYBACK",false,"Requires separate authenticated Test Mode checkout, captured payment webhook, rental entitlement and actual playback E2E; not inferred from DB readiness.",null,true);
      const states=Object.values(gates).map(x=>x.status);
      const overall=states.every(x=>x==="PASS")?"READY":states.includes("BLOCKED")?"BLOCKED":"NOT VERIFIED";
      results.push({film:film.name,slug:film.slug,titleId:film.id,titleStatus:title.status,overall,gates});
    }
    await client.query("rollback");
  } finally { client.release(); }
} catch(error) {
  console.error("RELEASE_AUDIT_ERROR:",error instanceof Error?error.message:String(error));
  process.exitCode=2;
} finally { await pool.end(); }

const report={audit:"CRAYONS_BRIDGE_THREE_FILM_RELEASE",target:"staging",mode:"READ_ONLY",generatedAt:now.toISOString(),readyCount:results.filter(x=>x.overall==="READY").length,filmCount:results.length,films:results};
const outDir=process.env.BRIDGE_RELEASE_AUDIT_OUTPUT_DIR||"artifacts/three-film-release-audit";
await mkdir(outDir,{recursive:true});
await writeFile(`${outDir}/summary.json`,JSON.stringify(report,null,2)+"\\n");
for(const film of results) await writeFile(`${outDir}/${film.slug}.json`,JSON.stringify({audit:report.audit,target:report.target,mode:report.mode,generatedAt:report.generatedAt,...film},null,2)+"\\n");
console.log(JSON.stringify(report,null,2));
if(results.length!==RELEASE_FILMS.length||results.some(x=>x.overall!=="READY")) {
  console.error("RELEASE_HOLD: one or more release gates are BLOCKED or NOT VERIFIED.");
  process.exitCode=1;
}
