#!/usr/bin/env node
import pg from "pg";
import { RELEASE_FILMS, hasWorldwideTvodGrant, ditCopiesMatch, gate } from "./three-film-release-audit-core.mjs";

const expectedRef = process.env.BRIDGE_RELEASE_AUDIT_EXPECTED_PROJECT_REF || "jbymleftneggcgutlcqu";
const target = process.env.BRIDGE_RELEASE_AUDIT_TARGET;
const databaseUrl = process.env.DATABASE_URL || "";

if (target !== "staging") {
  console.error("BLOCKED: BRIDGE_RELEASE_AUDIT_TARGET must be exactly staging; Production is never queried by this audit.");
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
async function rows(client, table, ids) {
  if (!(await tableExists(client, table))) return null;
  const result = await client.query(`select * from public.${table} where title_id = any($1::text[])`, [ids]);
  return result.rows;
}
function pointerMatches(pointer, asset) {
  return Boolean(pointer && asset && (asset.s3_key === pointer ||
    (asset.id && pointer.startsWith(asset.s3_key + ".verified/") && pointer.endsWith("/" + asset.id))));
}
function add(gates, name, ok, detail, unknown = false) {
  gates[name] = gate(ok ? "PASS" : unknown ? "NOT VERIFIED" : "BLOCKED", detail);
}

try {
  const client = await pool.connect();
  try {
    await client.query("begin read only");
    await client.query("set local statement_timeout = '15s'");
    const ids = RELEASE_FILMS.map((film) => film.id);
    const titleResult = await client.query(
      "select id, name, status, language, master_key, poster_key from public.bridge_titles where id = any($1::text[])",
      [ids],
    );
    const titleById = new Map(titleResult.rows.map((row) => [row.id, row]));
    const [assets, qc, grants, legal, certifications, packages] = await Promise.all([
      rows(client, "bridge_assets", ids),
      rows(client, "bridge_qc_cases", ids),
      rows(client, "bridge_rights_grants", ids),
      rows(client, "bridge_legal_cases", ids),
      rows(client, "bridge_title_gate_certifications", ids),
      rows(client, "bridge_destination_packages", ids),
    ]);
    const ditAvailable = await tableExists(client, "bridge_dit_ingest_sessions") &&
      await tableExists(client, "bridge_dit_copy_verifications");
    const ditSessions = ditAvailable ? (await client.query(
      "select * from public.bridge_dit_ingest_sessions where title_id = any($1::text[]) order by created_at desc",
      [ids],
    )).rows : [];
    const ditCopies = ditAvailable ? (await client.query(
      "select c.* from public.bridge_dit_copy_verifications c join public.bridge_dit_ingest_sessions s on s.id=c.session_id where s.title_id = any($1::text[])",
      [ids],
    )).rows : [];
    const ditObjectsAvailable = await tableExists(client, "bridge_dit_storage_objects");
    const ditObjects = ditObjectsAvailable ? (await client.query(
      "select o.* from public.bridge_dit_storage_objects o join public.bridge_dit_ingest_sessions s on s.id=o.session_id where s.title_id = any($1::text[])",
      [ids],
    )).rows : [];

    for (const film of RELEASE_FILMS) {
      const title = titleById.get(film.id);
      const filmGates = {};
      if (!title) {
        add(filmGates, "TITLE_RECORD", false, "Canonical Bridge title record not found.");
        results.push({ ...film, overall: "BLOCKED", gates: filmGates });
        continue;
      }
      add(filmGates, "TITLE_RECORD", true, "Canonical title record found.");

      const titleAssets = (assets || []).filter((a) => a.title_id === film.id && Number(a.byte_size) > 0);
      const master = titleAssets.find((a) => a.kind === "master" && pointerMatches(title.master_key, a));
      const artwork = titleAssets.find((a) => ["poster", "poster_vertical"].includes(a.kind) && pointerMatches(title.poster_key, a));
      add(filmGates, "MASTER_AND_ARTWORK", Boolean(master && artwork), "Verified current master and poster pointers must resolve to non-empty Bridge asset records.");

      const currentQc = (qc || []).some((item) => item.status === "PASSED" &&
        Array.isArray(item.reviewer_findings) &&
        item.reviewer_findings.some((finding) => finding.masterKey === title.master_key && finding.posterKey === title.poster_key));
      add(filmGates, "QC", currentQc, "QC must be PASSED for the current master and poster.");

      const titleGrants = (grants || []).filter((g) => g.title_id === film.id);
      const validGrant = titleGrants.find((g) => hasWorldwideTvodGrant(g, film.language, now) &&
        g.evidence?.[0]?.commercialTerms?.rightsOwnerSharePct === 80 &&
        g.evidence?.[0]?.commercialTerms?.distributorSharePct === 20);
      add(filmGates, "RIGHTS_AND_COMMERCIAL_TERMS", Boolean(validGrant), "Requires a current VALID WORLDWIDE TVOD grant, explicit window, original language and 80/20 commercial terms.");

      const legalApproved = Boolean(validGrant && (legal || []).some((item) => item.title_id === film.id &&
        item.status === "APPROVED" &&
        Array.isArray(item.evidence) &&
        item.evidence.some((entry) => entry.grantId === validGrant.id)));
      add(filmGates, "LEGAL", legalApproved, "Independent Legal approval must reference the exact active rights grant.");

      const cert = (certifications || []).find((item) => item.title_id === film.id);
      const gateChecks = [
        ["OTT_PREPARATION", cert?.ott_preparation_status === "READY", "OTT preparation certification must be READY."],
        ["PACKAGING", cert?.packaging_status === "COMPLETE", "Consumer packaging certification must be COMPLETE."],
        ["CURATION", cert?.curation_status === "APPROVED", "Editorial curation must be APPROVED."],
        ["DELIVERY", cert?.delivery_status === "READY", "Final delivery certification must be READY."],
      ];
      for (const [name, ok, detail] of gateChecks) add(filmGates, name, ok, detail);

      const packageReady = (packages || []).some((item) => item.title_id === film.id &&
        item.destination === "CRAYONS_LOOP" &&
        ["READY", "AUTHORIZED", "DELIVERED"].includes(String(item.readiness_state).toUpperCase()) &&
        validGrant && item.rights_grant_id === validGrant.id);
      add(filmGates, "LOOP_PACKAGE", packageReady, "A Loop destination package must be ready and bound to the verified grant.");

      const sessions = ditSessions.filter((s) => s.title_id === film.id);
      const signedSession = sessions.find((s) => ditCopiesMatch(s, ditCopies.filter((c) => c.session_id === s.id)));
      let ditOk = Boolean(signedSession);
      if (ditOk && ditObjectsAvailable) {
        const fileEvidence = await client.query(
          `select count(*)::int as source_count,
                  count(*) filter (where
                    exists (select 1 from public.bridge_dit_storage_objects p
                      where p.session_id=f.session_id and p.relative_path=f.relative_path
                        and p.copy_type='PRIMARY' and p.status='VERIFIED'
                        and p.sha256=f.sha256 and p.byte_size=f.byte_size
                        and length(trim(p.bucket_name))>0 and length(trim(p.object_key))>0)
                    and exists (select 1 from public.bridge_dit_storage_objects r
                      where r.session_id=f.session_id and r.relative_path=f.relative_path
                        and r.copy_type='RECOVERY' and r.status='VERIFIED'
                        and r.sha256=f.sha256 and r.byte_size=f.byte_size
                        and length(trim(r.bucket_name))>0 and length(trim(r.object_key))>0)
                  )::int as matched_files
             from public.bridge_dit_ingest_files f where f.session_id=$1`,
          [signedSession.id],
        );
        ditOk = Number(fileEvidence.rows[0]?.source_count || 0) > 0 &&
          Number(fileEvidence.rows[0]?.matched_files || 0) === Number(fileEvidence.rows[0]?.source_count || 0);
      } else if (ditOk && !ditObjectsAvailable) {
        ditOk = false;
      }
      add(filmGates, "DIT_PRIMARY_RECOVERY", ditOk, ditAvailable && ditObjectsAvailable
        ? "Signed-off DIT session must have matching, verified per-file Primary and Recovery object evidence."
        : "DIT session, copy verification or per-file Primary/Recovery evidence tables are unavailable.");

      add(filmGates, "PAYMENT_ENTITLEMENT_PLAYBACK", false,
        "NOT VERIFIED: requires a real authenticated rental, captured payment, entitlement and playback E2E; a database readiness scan cannot substitute for it.", true);

      const states = Object.values(filmGates).map((item) => item.status);
      const overall = states.every((state) => state === "PASS") ? "READY" :
        states.includes("BLOCKED") ? "BLOCKED" : "NOT VERIFIED";
      results.push({ ...film, titleStatus: title.status, overall, gates: filmGates });
    }
    await client.query("rollback");
  } finally {
    client.release();
  }
} catch (error) {
  console.error("RELEASE_AUDIT_ERROR:", error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
} finally {
  await pool.end();
}

console.log(JSON.stringify({
  audit: "CRAYONS_BRIDGE_THREE_FILM_RELEASE",
  target: "staging",
  mode: "READ_ONLY",
  generatedAt: now.toISOString(),
  readyCount: results.filter((item) => item.overall === "READY").length,
  films: results,
}, null, 2));

if (results.length !== RELEASE_FILMS.length || results.some((item) => item.overall !== "READY")) {
  console.error("RELEASE_HOLD: one or more release gates are BLOCKED or NOT VERIFIED.");
  process.exitCode = 1;
}
