import { writeFile } from "node:fs/promises";
import { createSign, createHash, createCipheriv, publicEncrypt, randomBytes, constants } from "node:crypto";

const TENANCY = required("OCI_TENANCY_OCID");
const REGION = required("OCI_REGION");
const NAMESPACE = required("OCI_NAMESPACE");
const PRIMARY_BUCKET = required("OCI_PRIMARY_BUCKET");
const RECOVERY_BUCKET = required("OCI_RECOVERY_BUCKET");
const RECIPIENT_PUBLIC_KEY = required("OCI_EVIDENCE_RECIPIENT_PUBLIC_KEY");
const PRIMARY = credentials("PRIMARY");
const RECOVERY = credentials("RECOVERY");
if (PRIMARY.user === RECOVERY.user) throw new Error("Primary and Recovery principals must be distinct");
if (PRIMARY_BUCKET === RECOVERY_BUCKET) throw new Error("Primary and Recovery bucket names must differ");

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}
function credentials(prefix) {
  const user = required(`OCI_${prefix}_USER_OCID`);
  const fingerprint = required(`OCI_${prefix}_FINGERPRINT`);
  const key = required(`OCI_${prefix}_PRIVATE_KEY`).replaceAll("\\r\\n", "\n").replaceAll("\\n", "\n").replace(/^\uFEFF/, "");
  return { user, fingerprint, key };
}
function signHeaders(url, method, auth) {
  const date = new Date().toUTCString();
  const target = `${method.toLowerCase()} ${url.pathname}${url.search}`;
  const canonical = `(request-target): ${target}\nhost: ${url.host}\ndate: ${date}`;
  const signer = createSign("RSA-SHA256");
  signer.update(canonical);
  signer.end();
  const signature = signer.sign(auth.key, "base64");
  return {
    date,
    host: url.host,
    authorization: `Signature version="1",keyId="${TENANCY}/${auth.user}/${auth.fingerprint}",algorithm="rsa-sha256",headers="(request-target) host date",signature="${signature}"`,
  };
}
const objectBase = `https://objectstorage.${REGION}.oraclecloud.com`;
const identityBase = `https://identity.${REGION}.oci.oraclecloud.com`;
async function request(base, path, auth, { allow404 = false, allow403 = false } = {}) {
  const url = new URL(path, base);
  const response = await fetch(url, { method: "GET", headers: signHeaders(url, "GET", auth), redirect: "error", signal: AbortSignal.timeout(30000) });
  if (allow404 && response.status === 404) return { status: 404, data: null };
  if (allow403 && response.status === 403) return { status: 403, data: null };
  if (!response.ok) throw new Error(`Read-only OCI GET failed with HTTP ${response.status} for ${url.pathname}`);
  const body = await response.text();
  return { status: response.status, data: body ? JSON.parse(body) : null, headers: response.headers };
}
async function listIdentity(path, auth, query = {}, maxPages = 100) {
  const rows = [];
  let page;
  for (let i = 0; i < maxPages; i++) {
    const q = new URLSearchParams({ limit: "1000", ...query });
    if (page) q.set("page", page);
    const result = await request(identityBase, `/20160918/${path}?${q}`, auth);
    if (!Array.isArray(result.data)) throw new Error(`Unexpected OCI Identity response for ${path}`);
    rows.push(...result.data);
    page = result.headers.get("opc-next-page");
    if (!page) return rows;
  }
  throw new Error(`OCI Identity pagination exceeded safety limit for ${path}`);
}
async function bucketDetails(bucket, auth) {
  const result = await request(objectBase, `/n/${encodeURIComponent(NAMESPACE)}/b/${encodeURIComponent(bucket)}`, auth, { allow404: true, allow403: true });
  if (result.status === 403) return { status: "NOT_AUTHORIZED" };
  return result.status === 404 ? { status: "NOT_FOUND_OR_NOT_AUTHORIZED" } : {
    status: "READABLE",
    name: result.data.name,
    compartmentId: result.data.compartmentId,
    createdBy: result.data.createdBy,
    timeCreated: result.data.timeCreated,
    etag: result.data.etag,
    namespace: result.data.namespace,
    publicAccessType: result.data.publicAccessType,
    storageTier: result.data.storageTier,
    versioning: result.data.versioning,
    autoTiering: result.data.autoTiering,
    objectEventsEnabled: result.data.objectEventsEnabled,
    kmsKeyId: result.data.kmsKeyId,
    freeformTags: result.data.freeformTags,
    definedTags: result.data.definedTags,
  };
}
async function optionalConfig(bucket, endpoint, auth) {
  const path = `/n/${encodeURIComponent(NAMESPACE)}/b/${encodeURIComponent(bucket)}/${endpoint}`;
  const result = await request(objectBase, path, auth, { allow404: true, allow403: true });
  if (result.status === 403) return { status: "NOT_AUTHORIZED" };
  if (result.status === 404) return { status: "NOT_FOUND_OR_UNSUPPORTED" };
  return { status: "READABLE", data: result.data };
}
async function accessProbe(bucket, auth) {
  const result = await request(objectBase, `/n/${encodeURIComponent(NAMESPACE)}/b/${encodeURIComponent(bucket)}`, auth, { allow404: true, allow403: true });
  if (result.status === 403) return "DENIED_403";
  return result.status === 404 ? "NOT_FOUND_OR_NOT_AUTHORIZED_404" : "READABLE";
}
function safePolicy(policy) {
  return { id: policy.id, name: policy.name, compartmentId: policy.compartmentId, lifecycleState: policy.lifecycleState, statements: policy.statements, versionDate: policy.versionDate, timeCreated: policy.timeCreated };
}
const report = {
  generatedAt: new Date().toISOString(),
  reportType: "OCI_PRIMARY_RECOVERY_READ_ONLY_CONFIGURATION_AND_IAM_EVIDENCE",
  tenancyId: TENANCY,
  region: REGION,
  namespace: NAMESPACE,
  principals: { primary: PRIMARY.user, recovery: RECOVERY.user, distinct: PRIMARY.user !== RECOVERY.user },
  buckets: {},
  accessProbes: {},
  iam: {},
  effectivePermissionsAssessment: "POLICY_AND_MEMBERSHIP_EVIDENCE_COLLECTED; HUMAN_REVIEW_REQUIRED; NO_COMPLETE_OCI_POLICY_SIMULATOR_USED",
  limitations: [
    "This report does not read, list, download, copy, upload, tier, restore, or delete any object.",
    "A 404 response is reported as NOT_FOUND_OR_NOT_AUTHORIZED because OCI may conceal inaccessible resources.",
    "IAM policy statements, group memberships, and dynamic-group rules are collected for a human effective-permissions review; this script does not claim to implement OCI's complete policy evaluator.",
    "A successful GET proves read access only. It does not prove write access is denied.",
    "Retention/lifecycle/replication endpoints may return NOT_FOUND_OR_UNSUPPORTED; that status is not interpreted as proof that a feature is disabled."
  ],
  safety: { methods: ["GET"], objectListCalls: 0, objectContentReads: 0, writes: 0, copies: 0, restores: 0, deletes: 0, databaseWrites: 0 }
};

const primaryBucket = await bucketDetails(PRIMARY_BUCKET, PRIMARY);
const recoveryBucket = await bucketDetails(RECOVERY_BUCKET, RECOVERY);
report.buckets[PRIMARY_BUCKET] = {
  details: primaryBucket,
  retentionRules: await optionalConfig(PRIMARY_BUCKET, "retentionRules", PRIMARY),
  lifecycle: await optionalConfig(PRIMARY_BUCKET, "lifecycle", PRIMARY),
  replicationPolicies: await optionalConfig(PRIMARY_BUCKET, "replicationPolicies", PRIMARY),
};
report.buckets[RECOVERY_BUCKET] = {
  details: recoveryBucket,
  retentionRules: await optionalConfig(RECOVERY_BUCKET, "retentionRules", RECOVERY),
  lifecycle: await optionalConfig(RECOVERY_BUCKET, "lifecycle", RECOVERY),
  replicationPolicies: await optionalConfig(RECOVERY_BUCKET, "replicationPolicies", RECOVERY),
};
report.accessProbes = {
  primaryPrincipal: { primaryBucket: await accessProbe(PRIMARY_BUCKET, PRIMARY), recoveryBucket: await accessProbe(RECOVERY_BUCKET, PRIMARY) },
  recoveryPrincipal: { recoveryBucket: await accessProbe(RECOVERY_BUCKET, RECOVERY), primaryBucket: await accessProbe(PRIMARY_BUCKET, RECOVERY) },
};

const compartments = await listIdentity("compartments", PRIMARY, { compartmentId: TENANCY, compartmentIdInSubtree: "true", accessLevel: "ACCESSIBLE" });
const policies = [];
const groups = [];
const users = [];
const dynamicGroups = [];
for (const compartment of [{ id: TENANCY }, ...compartments]) {
  const compartmentId = compartment.id;
  const [p, g, u, d] = await Promise.all([
    listIdentity("policies", PRIMARY, { compartmentId }),
    listIdentity("groups", PRIMARY, { compartmentId }),
    listIdentity("users", PRIMARY, { compartmentId }),
    listIdentity("dynamicGroups", PRIMARY, { compartmentId }),
  ]);
  policies.push(...p); groups.push(...g); users.push(...u); dynamicGroups.push(...d);
}
const memberships = [];
for (const user of users) {
  memberships.push(...await listIdentity("userGroupMemberships", PRIMARY, { userId: user.id }));
}
const bucketCompartmentIds = [...new Set([primaryBucket.compartmentId, recoveryBucket.compartmentId].filter(Boolean))];
const ancestors = [];
for (const id of bucketCompartmentIds) {
  const chain = [];
  let current = compartments.find(c => c.id === id);
  const seen = new Set();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    chain.push({ id: current.id, name: current.name, lifecycleState: current.lifecycleState, compartmentId: current.compartmentId });
    current = compartments.find(c => c.id === current.compartmentId);
  }
  ancestors.push({ bucketCompartmentId: id, chain });
}
report.iam = {
  compartments: compartments.map(c => ({ id: c.id, name: c.name, compartmentId: c.compartmentId, lifecycleState: c.lifecycleState })),
  bucketCompartmentAncestors: ancestors,
  policies: policies.map(safePolicy),
  groups: groups.map(g => ({ id: g.id, name: g.name, compartmentId: g.compartmentId, lifecycleState: g.lifecycleState })),
  users: users.map(u => ({ id: u.id, name: u.name, description: u.description, lifecycleState: u.lifecycleState, isMfaActivated: u.isMfaActivated })),
  dynamicGroups: dynamicGroups.map(g => ({ id: g.id, name: g.name, description: g.description, matchingRule: g.matchingRule, lifecycleState: g.lifecycleState })),
  userGroupMemberships: memberships.map(m => ({ id: m.id, userId: m.userId, groupId: m.groupId, lifecycleState: m.lifecycleState })),
};

const plaintext = Buffer.from(JSON.stringify(report, null, 2));
const dataKey = randomBytes(32);
const iv = randomBytes(12);
const cipher = createCipheriv("aes-256-gcm", dataKey, iv);
const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
const tag = cipher.getAuthTag();
const wrappedKey = publicEncrypt({ key: RECIPIENT_PUBLIC_KEY, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, dataKey);
const envelope = {
  format: "CRAYONS_BRIDGE_OCI_EVIDENCE_ENCRYPTED_V1",
  algorithm: "RSA-OAEP-SHA256 + AES-256-GCM",
  wrappedKey: wrappedKey.toString("base64"),
  iv: iv.toString("base64"),
  authTag: tag.toString("base64"),
  ciphertext: ciphertext.toString("base64"),
  plaintextSha256: createHash("sha256").update(plaintext).digest("hex")
};
await writeFile("oci-primary-recovery-evidence.enc", JSON.stringify(envelope) + "\n", { mode: 0o600 });
console.log(JSON.stringify({
  reportType: report.reportType,
  generatedAt: report.generatedAt,
  region: report.region,
  bucketReadStatus: Object.fromEntries(Object.entries(report.buckets).map(([name, value]) => [name, value.details.status])),
  accessProbes: report.accessProbes,
  iamRecordCounts: { compartments: compartments.length, policies: policies.length, groups: groups.length, users: users.length, dynamicGroups: dynamicGroups.length, memberships: memberships.length },
  encryptedArtifact: "oci-primary-recovery-evidence.enc",
  safety: report.safety,
  effectivePermissionsAssessment: report.effectivePermissionsAssessment
}, null, 2));
