import { createPrivateKey, createPublicKey, createSign, createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import pg from "pg";

const { Pool } = pg;
const EXPECTED_BUCKET = "bucket-20260526-1544";
const EXPECTED_REGION = "ap-mumbai-1";
const MAX_OBJECTS = Number.parseInt(process.env.OCI_INVENTORY_MAX_OBJECTS || "100000", 10);
const PAGE_SIZE = 1000;
const CONCURRENCY = 8;

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error("Missing required environment variable: " + name);
  return value;
}
function normalizePrivateKey(value) {
  let key = value.trim();
  if (key.startsWith('"') && key.endsWith('"')) {
    try { const parsed = JSON.parse(key); if (typeof parsed === "string") key = parsed; } catch {}
  }
  return key.replaceAll("\\r\\n", "\n").replaceAll("\\n", "\n").replace(/^\uFEFF/, "");
}
function fingerprintFromKey(key) {
  const der = createPublicKey(createPrivateKey(key)).export({ type: "spki", format: "der" });
  return createHash("md5").update(der).digest("hex").match(/.{1,2}/g).join(":");
}
const tenancy = required("OCI_TENANCY_OCID");
const user = required("OCI_USER_OCID");
const privateKey = normalizePrivateKey(required("OCI_PRIVATE_KEY"));
const fingerprint = process.env.OCI_FINGERPRINT?.trim() || fingerprintFromKey(privateKey);
const region = required("OCI_REGION");
const namespace = required("OCI_NAMESPACE");
const bucket = required("OCI_BUCKET_NAME");
const databaseUrl = required("BRIDGE_DATABASE_READONLY_URL");

if (bucket !== EXPECTED_BUCKET || region !== EXPECTED_REGION) throw new Error("Refusing unexpected OCI bucket or region.");
if (!Number.isSafeInteger(MAX_OBJECTS) || MAX_OBJECTS < 1 || MAX_OBJECTS > 500000) throw new Error("OCI_INVENTORY_MAX_OBJECTS must be 1..500000.");

const endpoint = "https://objectstorage." + region + ".oraclecloud.com";
function authHeaders(url, method) {
  const date = new Date().toUTCString();
  const canonical = "(request-target): " + method.toLowerCase() + " " + url.pathname + url.search + "\nhost: " + url.host + "\ndate: " + date;
  const signer = createSign("RSA-SHA256");
  signer.update(canonical); signer.end();
  return {
    date,
    host: url.host,
    authorization: 'Signature version="1",keyId="' + tenancy + "/" + user + "/" + fingerprint + '",algorithm="rsa-sha256",headers="(request-target) host date",signature="' + signer.sign(privateKey, "base64") + '"',
  };
}
async function ociRequest(path, method = "GET") {
  const url = new URL(path, endpoint);
  const response = await fetch(url, { method, headers: authHeaders(url, method), redirect: "error", signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error("OCI " + method + " request failed with HTTP " + response.status);
  return response;
}
function csvCell(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return '"' + text.replaceAll('"', '""') + '"';
}
function toCsv(rows, columns) {
  return [columns.join(","), ...rows.map(row => columns.map(key => csvCell(row[key])).join(","))].join("\n") + "\n";
}
function normalizeObjectKey(value) {
  if (!value) return "";
  let key = String(value).trim();
  try {
    if (key.startsWith("oci://")) {
      const rest = key.slice(6);
      const slash = rest.indexOf("/");
      key = slash >= 0 ? rest.slice(slash + 1) : rest;
    } else if (/^https?:\/\//i.test(key)) {
      const parsed = new URL(key);
      const marker = "/o/";
      const at = parsed.pathname.indexOf(marker);
      key = at >= 0 ? decodeURIComponent(parsed.pathname.slice(at + marker.length)) : parsed.pathname.replace(/^\/+/, "");
    } else {
      key = decodeURIComponent(key);
    }
  } catch {}
  return key.replace(/^\/+/, "").replaceAll("\\", "/");
}
const pool = new Pool({
  connectionString: databaseUrl,
  ssl: { rejectUnauthorized: true },
  max: 1,
  connectionTimeoutMillis: 20000,
  statement_timeout: 60000,
  application_name: "bridge-oci-readonly-inventory",
});
let db;
try {
  db = await pool.connect();
  await db.query("BEGIN READ ONLY");
  const readOnly = await db.query("SHOW transaction_read_only");
  if (readOnly.rows[0]?.transaction_read_only !== "on") throw new Error("Database session is not read-only; aborting.");

  const [assets, production, dit, versions, titles] = await Promise.all([
    db.query("SELECT id, title_id, s3_key, verified_object_key, kind, byte_size, content_type, archived_at FROM public.bridge_assets"),
    db.query("SELECT id, title_id, file_name, file_path, category, file_size, content_type FROM public.bridge_production_assets"),
    db.query("SELECT id, object_key, bucket_name, session_id, relative_path, byte_size, status FROM public.bridge_dit_storage_objects"),
    db.query("SELECT id, title_id, s3_key, checksum_sha256, byte_size FROM public.bridge_asset_versions"),
    db.query("SELECT id, name, slug, master_key, poster_key, archived_at FROM public.bridge_titles"),
  ]);

  const titleById = new Map(titles.rows.map(row => [row.id, row]));
  const keyIndex = new Map();
  function addKey(rawKey, ref) {
    const key = normalizeObjectKey(rawKey);
    if (!key) return;
    if (!keyIndex.has(key)) keyIndex.set(key, []);
    keyIndex.get(key).push(ref);
  }
  for (const row of assets.rows) {
    addKey(row.s3_key, { source: "bridge_assets.s3_key", id: row.id, titleId: row.title_id, kind: row.kind, archived: Boolean(row.archived_at) });
    addKey(row.verified_object_key, { source: "bridge_assets.verified_object_key", id: row.id, titleId: row.title_id, kind: row.kind, archived: Boolean(row.archived_at) });
  }
  for (const row of production.rows) addKey(row.file_path, { source: "bridge_production_assets.file_path", id: row.id, titleId: row.title_id, kind: row.category, archived: false });
  for (const row of dit.rows) addKey(row.object_key, { source: "bridge_dit_storage_objects.object_key", id: row.id, titleId: null, kind: "DIT:" + (row.status || ""), archived: false });
  for (const row of versions.rows) addKey(row.s3_key, { source: "bridge_asset_versions.s3_key", id: row.id, titleId: row.title_id, kind: "version", archived: false });
  for (const row of titles.rows) {
    addKey(row.master_key, { source: "bridge_titles.master_key", id: row.id, titleId: row.id, kind: "master_key", archived: Boolean(row.archived_at) });
    addKey(row.poster_key, { source: "bridge_titles.poster_key", id: row.id, titleId: row.id, kind: "poster_key", archived: Boolean(row.archived_at) });
  }

  const objects = [];
  let start;
  let pages = 0;
  while (true) {
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), fields: "name,size,md5,timeCreated,storageTier,archivalState" });
    if (start) params.set("start", start);
    const path = "/n/" + encodeURIComponent(namespace) + "/b/" + encodeURIComponent(bucket) + "/o?" + params.toString();
    const page = await (await ociRequest(path)).json();
    const batch = Array.isArray(page.objects) ? page.objects : [];
    objects.push(...batch);
    pages += 1;
    if (objects.length > MAX_OBJECTS) throw new Error("Object count exceeded safety cap. No partial report will be uploaded.");
    if (!page.nextStartWith || batch.length === 0) break;
    start = page.nextStartWith;
    if (pages > Math.ceil(MAX_OBJECTS / PAGE_SIZE) + 1) throw new Error("Pagination safety limit exceeded.");
  }

  async function mapLimit(items, limit, mapper) {
    const results = new Array(items.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (true) {
        const index = next++;
        if (index >= items.length) return;
        results[index] = await mapper(items[index], index);
      }
    }));
    return results;
  }

  const inventory = await mapLimit(objects, CONCURRENCY, async object => {
    const name = String(object.name || "");
    const headPath = "/n/" + encodeURIComponent(namespace) + "/b/" + encodeURIComponent(bucket) + "/o/" + encodeURIComponent(name);
    let lastModified = "";
    try {
      const head = await ociRequest(headPath, "HEAD");
      lastModified = head.headers.get("last-modified") || "";
    } catch (error) {
      // Preserve the row, but make metadata failure visible rather than pretending a date exists.
      lastModified = "HEAD_FAILED:" + String(error.message || error).slice(0, 100);
    }
    const refs = keyIndex.get(normalizeObjectKey(name)) || [];
    const titleIds = [...new Set(refs.map(ref => ref.titleId).filter(Boolean))];
    const titleNames = [...new Set(titleIds.map(id => titleById.get(id)?.name).filter(Boolean))];
    const ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
    const mediaType = /^(mov|mp4|mxf|avi|mkv|m2ts|mts|webm|ts)$/.test(ext) ? "VIDEO" :
      /^(jpg|jpeg|png|gif|webp|tif|tiff|bmp|heic|dpx|exr)$/.test(ext) ? "IMAGE" :
      /^(pdf|doc|docx|xls|xlsx|ppt|pptx|txt|rtf|csv|odt|ods)$/.test(ext) ? "DOCUMENT" :
      /^(wav|mp3|aac|flac|m4a|ogg)$/.test(ext) ? "AUDIO" : "OTHER";
    const testFlag = /(^|[^a-z])(test|testing|sample|temp|tmp|e2e|dummy|demo|draft-upload)([^a-z]|$)/i.test(name);
    const baseName = name.split("/").pop().toLowerCase();
    const duplicateGroup = object.md5 ? "md5:" + object.md5 : "";
    const duplicateNameSize = String(object.size ?? "") + ":" + baseName;
    return {
      object_name: name,
      size_bytes: object.size ?? "",
      storage_tier: object.storageTier || "UNKNOWN",
      last_modified_at: lastModified,
      created_at: object.timeCreated || "",
      content_md5: object.md5 || "",
      media_category: mediaType,
      db_match_status: refs.length ? (refs.length > 1 ? "MATCHED_MULTIPLE_DB_REFERENCES" : "MATCHED_DB_REFERENCE") : "ORPHAN_CANDIDATE",
      db_reference_count: refs.length,
      db_reference_sources: [...new Set(refs.map(ref => ref.source))].join("|"),
      bridge_asset_ids: [...new Set(refs.filter(ref => ref.source.startsWith("bridge_assets")).map(ref => ref.id))].join("|"),
      production_asset_ids: [...new Set(refs.filter(ref => ref.source === "bridge_production_assets.file_path").map(ref => ref.id))].join("|"),
      title_ids: titleIds.join("|"),
      title_names: titleNames.join("|"),
      title_link_status: titleIds.length ? "TITLE_LINKED" : "NO_TITLE_LINK_FOUND",
      test_upload_candidate: testFlag ? "YES_REVIEW" : "NO_KEYWORD_MATCH",
      duplicate_group: duplicateGroup,
      duplicate_name_size_candidate: duplicateNameSize,
      duplicate_basis: object.md5 ? "MD5_AVAILABLE; compare group" : "SAME_BASENAME_AND_SIZE_ONLY; weak candidate",
      archival_state: object.archivalState || "",
    };
  });

  const md5Groups = new Map();
  const nameSizeGroups = new Map();
  for (const row of inventory) {
    if (row.content_md5) {
      if (!md5Groups.has(row.content_md5)) md5Groups.set(row.content_md5, []);
      md5Groups.get(row.content_md5).push(row);
    } else {
      if (!nameSizeGroups.has(row.duplicate_name_size_candidate)) nameSizeGroups.set(row.duplicate_name_size_candidate, []);
      nameSizeGroups.get(row.duplicate_name_size_candidate).push(row);
    }
  }
  for (const group of md5Groups.values()) if (group.length > 1) for (const row of group) row.duplicate_candidate = "YES_STRONG_MD5_MATCH";
  for (const group of nameSizeGroups.values()) if (group.length > 1) for (const row of group) row.duplicate_candidate = "YES_WEAK_NAME_SIZE_MATCH";
  for (const row of inventory) row.duplicate_candidate ||= "NO_MATCH_FOUND";

  const baseColumns = [
    "object_name","size_bytes","storage_tier","last_modified_at","created_at","content_md5",
    "media_category","db_match_status","db_reference_count","db_reference_sources",
    "bridge_asset_ids","production_asset_ids","title_ids","title_names","title_link_status",
    "test_upload_candidate","duplicate_candidate","duplicate_basis","archival_state",
  ];
  const orphanRows = inventory.filter(row => row.db_match_status === "ORPHAN_CANDIDATE");
  const duplicateRows = inventory.filter(row => row.duplicate_candidate.startsWith("YES_"));
  const testRows = inventory.filter(row => row.test_upload_candidate === "YES_REVIEW");
  const outsideTitleRows = inventory.filter(row => row.title_link_status === "NO_TITLE_LINK_FOUND");

  await writeFile("oci-object-inventory.csv", toCsv(inventory, baseColumns), { mode: 0o600 });
  await writeFile("oci-orphan-candidates.csv", toCsv(orphanRows, baseColumns), { mode: 0o600 });
  await writeFile("oci-duplicate-candidates.csv", toCsv(duplicateRows, baseColumns), { mode: 0o600 });
  await writeFile("oci-test-upload-candidates.csv", toCsv(testRows, baseColumns), { mode: 0o600 });
  await writeFile("oci-no-title-link-candidates.csv", toCsv(outsideTitleRows, baseColumns), { mode: 0o600 });

  const summary = {
    report_type: "BRIDGE_OCI_READ_ONLY_FILE_INVENTORY",
    generated_at: new Date().toISOString(),
    region, bucket, pages_read: pages, complete: true,
    object_count: inventory.length,
    total_bytes: inventory.reduce((sum, row) => sum + (Number(row.size_bytes) || 0), 0),
    db_reference_rows: assets.rows.length + production.rows.length + dit.rows.length + versions.rows.length + titles.rows.length,
    matched_objects: inventory.length - orphanRows.length,
    orphan_candidates: orphanRows.length,
    duplicate_candidates: duplicateRows.length,
    test_upload_candidates: testRows.length,
    no_title_link_candidates: outsideTitleRows.length,
    last_modified_head_failures: inventory.filter(row => String(row.last_modified_at).startsWith("HEAD_FAILED:")).length,
    by_storage_tier: inventory.reduce((acc, row) => { acc[row.storage_tier] = (acc[row.storage_tier] || 0) + 1; return acc; }, {}),
    by_media_category: inventory.reduce((acc, row) => { acc[row.media_category] = (acc[row.media_category] || 0) + 1; return acc; }, {}),
    safety: {
      db_transaction_read_only: true, db_operations: ["SELECT only"],
      oci_operations: ["ListObjects GET", "HeadObject HEAD"],
      object_body_downloads: 0, uploads: 0, copies: 0, renames: 0,
      tier_changes: 0, restores: 0, deletes: 0, database_writes: 0,
      title_rights_license_publication_changes: 0,
    },
    interpretation: {
      orphan_candidates: "No exact key/path match was found in the queried Bridge reference tables. Review before treating as truly orphaned.",
      duplicate_candidates: "MD5 groups are strong candidates; basename+size matches are weak candidates only. No files were downloaded or hashed.",
      no_title_link_candidates: "No title_id association was found through exact DB key references; these may be production-wide files or unregistered media.",
      test_upload_candidates: "Filename keyword heuristic only; human review required.",
    },
  };
  await writeFile("oci-inventory-summary.json", JSON.stringify(summary, null, 2) + "\n", { mode: 0o600 });
  console.log(JSON.stringify(summary, null, 2));
  await db.query("COMMIT");
} catch (error) {
  if (db) { try { await db.query("ROLLBACK"); } catch {} }
  throw error;
} finally {
  db?.release();
  await pool.end();
}
