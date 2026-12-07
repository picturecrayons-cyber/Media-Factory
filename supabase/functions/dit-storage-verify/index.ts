import "jsr:@supabase/functions-js/edge-runtime.d.ts";
/// <reference types="npm:@types/node@22.16.5" />
import { createClient } from "npm:@supabase/supabase-js@2.117.2";
import { createHash, createPrivateKey, createPublicKey, createSign } from "node:crypto";

type Json = Record<string, unknown>;
type FileRow = { relative_path: string; byte_size: number; sha256: string };
type ObjectRow = {
  relative_path: string;
  copy_type: "PRIMARY" | "RECOVERY";
  object_key: string;
  bucket_name: string;
  status: string;
};

const allowedOrigins = new Set([
  "https://www.crayonspictures.in",
  "https://bridge.crayonspictures.in",
]);

function corsHeaders(req: Request) {
  const origin = req.headers.get("origin") ?? "";
  return {
    "access-control-allow-origin": allowedOrigins.has(origin) ? origin : "https://www.crayonspictures.in",
    "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
    "access-control-allow-methods": "POST, OPTIONS",
    "content-type": "application/json; charset=utf-8",
    vary: "Origin",
  };
}

function response(req: Request, status: number, body: Json) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders(req) });
}

function requiredEnv(name: string) {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`Missing required server configuration: ${name}`);
  return value;
}

function normalizePem(value: string) {
  let pem = value.trim();
  if (pem.startsWith('"') && pem.endsWith('"')) {
    try {
      const parsed = JSON.parse(pem);
      if (typeof parsed === "string") pem = parsed;
    } catch { /* crypto parser will reject malformed PEM */ }
  }
  pem = pem.replaceAll("\\r\\n", "\n").replaceAll("\\n", "\n").replace(/^\uFEFF/, "");
  if (!pem.includes("BEGIN PRIVATE KEY") && !pem.includes("BEGIN RSA PRIVATE KEY")) {
    throw new Error("OCI private key must be PEM encoded");
  }
  return pem;
}

function ociConfig() {
  const privateKey = normalizePem(requiredEnv("OCI_PRIVATE_KEY"));
  const fingerprint = Deno.env.get("OCI_FINGERPRINT")?.trim() || createHash("md5")
    .update(createPublicKey(createPrivateKey(privateKey)).export({ type: "spki", format: "der" }))
    .digest("hex").match(/.{1,2}/g)!.join(":");
  return {
    tenancy: requiredEnv("OCI_TENANCY_OCID"),
    user: requiredEnv("OCI_USER_OCID"),
    fingerprint,
    privateKey,
    region: requiredEnv("OCI_REGION"),
    primaryBucket: requiredEnv("OCI_BUCKET_NAME"),
    recoveryBucket: requiredEnv("OCI_RECOVERY_BUCKET_NAME"),
  };
}

function signOciRequest(cfg: ReturnType<typeof ociConfig>, method: "GET" | "HEAD", url: URL) {
  const date = new Date().toUTCString();
  const requestTarget = `${method.toLowerCase()} ${url.pathname}${url.search}`;
  const signingString = `(request-target): ${requestTarget}\nhost: ${url.host}\ndate: ${date}`;
  const signer = createSign("RSA-SHA256");
  signer.update(signingString);
  signer.end();
  const signature = signer.sign(createPrivateKey(cfg.privateKey), "base64");
  return {
    date,
    authorization: `Signature version="1",keyId="${cfg.tenancy}/${cfg.user}/${cfg.fingerprint}",algorithm="rsa-sha256",headers="(request-target) host date",signature="${signature}"`,
  };
}

async function ociFetch(
  cfg: ReturnType<typeof ociConfig>,
  method: "GET" | "HEAD",
  path: string,
  timeoutMs = 15_000,
) {
  const url = new URL(path, `https://objectstorage.${cfg.region}.oraclecloud.com`);
  const signed = signOciRequest(cfg, method, url);
  return await fetch(url, {
    method,
    headers: { date: signed.date, authorization: signed.authorization },
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
  });
}

async function resolveNamespace(cfg: ReturnType<typeof ociConfig>) {
  const res = await ociFetch(cfg, "GET", "/n/");
  if (!res.ok) throw new Error(`OCI namespace lookup failed (${res.status})`);
  const namespace = (await res.text()).replaceAll('"', "").trim();
  if (!namespace) throw new Error("OCI namespace response was empty");
  return namespace;
}

async function verifyOciObject(
  cfg: ReturnType<typeof ociConfig>,
  namespace: string,
  bucket: string,
  key: string,
  expectedBytes: number,
  expectedSha256: string,
) {
  const path = `/n/${encodeURIComponent(namespace)}/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(key)}`;
  const head = await ociFetch(cfg, "HEAD", path);
  if (!head.ok) throw new Error(`OCI HEAD failed (${head.status})`);
  const headBytes = Number(head.headers.get("content-length") ?? "");
  const headEtag = head.headers.get("etag")?.replaceAll('"', "") ?? null;
  if (!Number.isSafeInteger(headBytes) || headBytes !== expectedBytes || !headEtag) {
    throw new Error("OCI HEAD size or ETag does not match the registered manifest");
  }

  const get = await ociFetch(cfg, "GET", path, 120_000);
  if (!get.ok || !get.body) throw new Error(`OCI GET failed (${get.status})`);
  const declaredBytes = Number(get.headers.get("content-length") ?? "");
  const getEtag = get.headers.get("etag")?.replaceAll('"', "") ?? null;
  if (declaredBytes !== expectedBytes || getEtag !== headEtag) {
    await get.body.cancel();
    throw new Error("OCI GET metadata differs from the independent HEAD result");
  }

  const hash = createHash("sha256");
  const reader = get.body.getReader();
  let byteSize = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      byteSize += value.byteLength;
      if (byteSize > expectedBytes) {
        await reader.cancel();
        throw new Error("OCI object exceeded the manifest byte size");
      }
      hash.update(value);
    }
  } finally {
    reader.releaseLock();
  }
  const sha256 = hash.digest("hex");
  if (byteSize !== expectedBytes || sha256.toLowerCase() !== expectedSha256.toLowerCase()) {
    throw new Error("OCI object SHA-256 or byte size does not match the source manifest");
  }
  return { verified: true, byteSize, sha256, etag: headEtag };
}

async function resolveBridgeActor(admin: ReturnType<typeof createClient>, authUserId: string) {
  let profile: any = null;
  const direct = await admin.from("bridge_profiles")
    .select("user_id,account_type,organization_id,internal_role,email_verified")
    .eq("user_id", authUserId).maybeSingle();
  if (direct.error) throw new Error("Bridge profile lookup failed");
  profile = direct.data;

  if (!profile) {
    const link = await admin.from("bridge_loop_identity_links")
      .select("bridge_user_id").eq("auth_user_id", authUserId).maybeSingle();
    if (link.error) throw new Error("Bridge identity link lookup failed");
    if (link.data?.bridge_user_id) {
      const linked = await admin.from("bridge_profiles")
        .select("user_id,account_type,organization_id,internal_role,email_verified")
        .eq("user_id", link.data.bridge_user_id).maybeSingle();
      if (linked.error) throw new Error("Linked Bridge profile lookup failed");
      profile = linked.data;
    }
  }

  if (
    !profile ||
    profile.account_type !== "studio" ||
    profile.internal_role !== null ||
    profile.email_verified !== true ||
    !profile.organization_id
  ) {
    throw new Error("A verified Studio account with an active organization is required");
  }

  const organization = await admin.from("bridge_organizations")
    .select("id")
    .eq("id", profile.organization_id)
    .eq("status", "active")
    .maybeSingle();
  if (organization.error || !organization.data) {
    throw new Error("Active Studio organization is required");
  }

  const membership = await admin.from("bridge_organization_memberships")
    .select("membership_role")
    .eq("organization_id", profile.organization_id)
    .eq("user_id", profile.user_id)
    .eq("status", "active")
    .maybeSingle();
  if (membership.error) throw new Error("Studio membership lookup failed");
  if (!membership.data || !["owner", "admin", "producer", "dit"].includes(membership.data.membership_role)) {
    throw new Error("Active Studio owner, admin, producer or DIT membership is required");
  }
  return { bridgeUserId: profile.user_id as string, organizationId: profile.organization_id as string };
}

async function verifySession(admin: ReturnType<typeof createClient>, organizationId: string, sessionId: string) {
  const session = await admin.from("bridge_dit_ingest_sessions")
    .select("id,organization_id")
    .eq("id", sessionId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (session.error) throw new Error("DIT session lookup failed");
  if (!session.data) return { status: "BLOCKED", reason: "No DIT ingest session exists for this Studio organization" };

  const files: FileRow[] = [];
  for (let offset = 0; offset < 10000; offset += 500) {
    const page = await admin.from("bridge_dit_ingest_files")
      .select("relative_path,byte_size,sha256")
      .eq("session_id", sessionId)
      .order("relative_path", { ascending: true })
      .range(offset, offset + 499);
    if (page.error) throw new Error("DIT source manifest lookup failed");
    files.push(...((page.data ?? []) as FileRow[]));
    if ((page.data ?? []).length < 500) break;
  }
  if (!files.length) return { status: "BLOCKED", reason: "The DIT session has no registered source manifest files" };
  if (files.length >= 10000) return { status: "BLOCKED", reason: "Manifest exceeds the 9,999-file verification safety limit" };

  const objects: ObjectRow[] = [];
  for (let offset = 0; offset < 20000; offset += 500) {
    const page = await admin.from("bridge_dit_storage_objects")
      .select("relative_path,copy_type,object_key,bucket_name,status")
      .eq("session_id", sessionId)
      .in("copy_type", ["PRIMARY", "RECOVERY"])
      .range(offset, offset + 499);
    if (page.error) throw new Error("DIT storage object reference lookup failed");
    objects.push(...((page.data ?? []) as ObjectRow[]));
    if ((page.data ?? []).length < 500) break;
  }
  if (objects.length >= 20000) return { status: "BLOCKED", reason: "Storage reference count exceeds the verification safety limit" };
  const byKey = new Map<string, ObjectRow>();
  for (const item of objects) {
    const key = `${item.copy_type}:${item.relative_path}`;
    if (byKey.has(key)) return { status: "BLOCKED", reason: "Duplicate storage object references exist for a manifest file" };
    byKey.set(key, item);
  }

  const cfg = ociConfig();
  if (cfg.primaryBucket === cfg.recoveryBucket) {
    return { status: "BLOCKED", reason: "OCI Primary and Recovery must be separate buckets" };
  }
  const namespace = await resolveNamespace(cfg);
  const results: Array<{ relativePath: string; primary: Json; recovery: Json; verified: boolean }> = [];
  let next = 0;
  const workers = Array.from({ length: Math.min(4, files.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= files.length) return;
      const file = files[index]!;
      const verifyCopy = async (copyType: "PRIMARY" | "RECOVERY", expectedBucket: string): Promise<Json> => {
        const ref = byKey.get(`${copyType}:${file.relative_path}`);
        if (!ref || ref.status !== "VERIFIED" || ref.bucket_name !== expectedBucket || !ref.object_key) {
          return { verified: false, error: "Registered object reference missing, not VERIFIED, or in the wrong vault" };
        }
        try {
          return await verifyOciObject(cfg, namespace, expectedBucket, ref.object_key, Number(file.byte_size), file.sha256);
        } catch (error) {
          return { verified: false, error: error instanceof Error ? error.message : "OCI verification failed" };
        }
      };
      const [primary, recovery] = await Promise.all([
        verifyCopy("PRIMARY", cfg.primaryBucket),
        verifyCopy("RECOVERY", cfg.recoveryBucket),
      ]);
      const primaryHash = typeof primary.sha256 === "string" ? primary.sha256.toLowerCase() : "";
      const recoveryHash = typeof recovery.sha256 === "string" ? recovery.sha256.toLowerCase() : "";
      const expected = file.sha256.toLowerCase();
      const verified = primary.verified === true && recovery.verified === true &&
        primaryHash === expected && recoveryHash === expected && primaryHash === recoveryHash;
      results[index] = { relativePath: file.relative_path, primary, recovery, verified };
    }
  });
  await Promise.all(workers);

  const verifiedFileCount = results.filter((file) => file.verified).length;
  const failedFiles = results.filter((file) => !file.verified);
  return {
    status: failedFiles.length === 0 ? "PASS" : "FAIL",
    sessionId,
    sourceFileCount: files.length,
    verifiedFileCount,
    failedFileCount: failedFiles.length,
    allVerified: failedFiles.length === 0,
    failedFiles: failedFiles.slice(0, 100),
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    const origin = req.headers.get("origin") ?? "";
    if (origin && !allowedOrigins.has(origin)) return new Response("origin not allowed", { status: 403 });
    return new Response("ok", { headers: corsHeaders(req) });
  }
  if (req.method !== "POST") return response(req, 405, { status: "FAIL", error: "Method not allowed" });

  try {
    const authorization = req.headers.get("authorization") ?? "";
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) return response(req, 401, { status: "FAIL", error: "Authenticated user session required" });

    const supabaseUrl = requiredEnv("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
    if (!anonKey) throw new Error("Missing required server configuration: SUPABASE_ANON_KEY or SUPABASE_PUBLISHABLE_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY");
    if (!serviceKey) throw new Error("Missing required server configuration: SUPABASE_SERVICE_ROLE_KEY or SUPABASE_SECRET_KEY");

    const userClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${match[1]}` } },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser(match[1]);
    if (userError || !userData.user) return response(req, 401, { status: "FAIL", error: "Invalid or expired user session" });

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const actor = await resolveBridgeActor(admin, userData.user.id);
    const body = await req.json().catch(() => null);
    const sessionId = typeof body?.sessionId === "string" ? body.sessionId : "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) {
      return response(req, 400, { status: "FAIL", error: "A valid DIT sessionId is required" });
    }

    const result = await verifySession(admin, actor.organizationId, sessionId);
    return response(req, result.status === "PASS" ? 200 : result.status === "BLOCKED" ? 409 : 422, result as Json);
  } catch (error) {
    console.error("[dit-storage-verify] read-only verification failed", error);
    return response(req, 503, {
      status: "BLOCKED",
      error: error instanceof Error ? error.message : "Verification service unavailable",
    });
  }
});
