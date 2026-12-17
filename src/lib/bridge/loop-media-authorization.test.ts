import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { hasVerifiedOciReadback, isLoopMediaRoleAuthorized, type LoopMediaRole } from "./loop-media-authorization.ts";

const route = readFileSync(new URL("../../routes/api/loop/media.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../../../supabase/migrations/20261213090000_bridge_independent_legal_super_admin_approval.sql", import.meta.url), "utf8");
const hlsMigration = readFileSync(new URL("../../../supabase/migrations/20261217100000_bridge_loop_hls_package_resource_registry.sql", import.meta.url), "utf8");

test("Bridge media route applies the same authorization gate before selecting any media role", () => {
  const gate = route.indexOf("isLoopMediaRoleAuthorized(publication ?? null, input.role, now)");
  const firstAssetQuery = route.indexOf("let assetRows: AssetRow");
  assert.ok(gate >= 0 && firstAssetQuery > gate);
  for (const role of ["MASTER", "POSTER", "TRAILER", "HLS"]) assert.ok(route.includes(`input.role === "${role}"`));
});

test("legal evidence acceptance is Legal Reviewer-only and final license approval is Super Admin-only", () => {
  assert.match(migration, /reviewer_role is distinct from 'legal_reviewer'/);
  assert.match(migration, /approver_role is distinct from 'super_admin'/);
  assert.match(migration, /reviewer_email_verified is distinct from true/);
  assert.match(migration, /approver_email_verified is distinct from true/);
  assert.match(migration, /r\.reviewer_user_id <> new\.approved_by::text/);
  assert.match(migration, /before insert or update\s+on public\.bridge_legal_evidence_reviews/i);
  assert.match(migration, /reviewer\.email_verified is true/);
  assert.match(migration, /before insert or update\s+on public\.bridge_title_licenses/i);
  assert.match(migration, /create or replace function public\.public_loop_catalog\(\)/);
  assert.match(migration, /approver\.internal_role='super_admin' and approver\.email_verified is true/);
  assert.match(migration, /reviewer\.internal_role='legal_reviewer' and reviewer\.email_verified is true/);
  assert.match(migration, /er\.reviewer_user_id<>tl\.approved_by::text/);
});

test("media route requires DIT primary read-back joined to the immutable ingest manifest", () => {
  assert.equal((route.match(/join bridge_dit_storage_objects o on o\.id = a\.storage_object_id/g) || []).length, 3);
  assert.equal((route.match(/join bridge_dit_ingest_files f on f\.session_id = o\.session_id and f\.relative_path = o\.relative_path/g) || []).length, 3);
  assert.match(route, /hasVerifiedOciReadback\(asset, input\.bridgeTitleId\)/);
  assert.match(route, /liveObject\.etag !== asset\.storage_object_etag/);
});

test("negative media authorization matrix covers absent and revoked Bridge authorization for every role", () => {
  const roles: LoopMediaRole[] = ["POSTER", "TRAILER", "MASTER", "HLS"];
  const active = {
    authorization_status: "AUTHORIZED",
    title_status: "LICENSED",
    revoked_at: null,
    approved_at: "2026-12-01T00:00:00.000Z",
    window_start: "2026-12-01T00:00:00.000Z",
    window_end: "2027-12-01T00:00:00.000Z",
  };
  for (const role of roles) {
    assert.equal(isLoopMediaRoleAuthorized(null, role, Date.parse("2026-12-13T00:00:00.000Z")), false);
    assert.equal(isLoopMediaRoleAuthorized({ ...active, revoked_at: "2026-12-12T00:00:00.000Z" }, role, Date.parse("2026-12-13T00:00:00.000Z")), false);
  }
});

test("OCI integrity requires a real verified primary and recovery read-back for HLS and other media", () => {
  const evidence = {
    storage_provider: "OCI", storage_bucket: "primary", storage_verified_at: "2026-12-12T00:00:00.000Z",
    checksum_sha256: "a".repeat(64), byte_size: 100, storage_object_status: "VERIFIED",
    storage_copy_type: "PRIMARY", storage_object_verified_at: "2026-12-12T00:00:00.000Z",
    storage_object_etag: "etag", storage_object_sha256: "a".repeat(64), storage_object_byte_size: 100,
    manifest_sha256: "a".repeat(64), manifest_byte_size: 100, manifest_title_id: "title-1",
    primary_manifest_verified: true,
    recovery_bucket: "recovery", recovery_object_key: "recovery-key",
    recovery_object_status: "VERIFIED", recovery_copy_type: "RECOVERY",
    recovery_object_verified_at: "2026-12-12T00:00:00.000Z", recovery_object_etag: "recovery-etag",
    recovery_object_sha256: "a".repeat(64), recovery_object_byte_size: 100,
    recovery_manifest_verified: true,
  };
  assert.equal(hasVerifiedOciReadback(evidence, "title-1"), true);
  assert.equal(hasVerifiedOciReadback({ ...evidence, storage_object_status: "UPLOAD_PENDING" }, "title-1"), false);
  assert.equal(hasVerifiedOciReadback({ ...evidence, storage_object_sha256: "b".repeat(64) }, "title-1"), false);
  assert.equal(hasVerifiedOciReadback({ ...evidence, manifest_title_id: "other-title" }, "title-1"), false);
  assert.equal(hasVerifiedOciReadback({ ...evidence, recovery_object_status: "UPLOAD_PENDING" }, "title-1"), false);
  assert.equal(hasVerifiedOciReadback({ ...evidence, recovery_bucket: "primary" }, "title-1"), false);
  assert.equal(hasVerifiedOciReadback({ ...evidence, recovery_object_sha256: "b".repeat(64) }, "title-1"), false);
  assert.equal(hasVerifiedOciReadback({ ...evidence, recovery_manifest_verified: false }, "title-1"), false);
  assert.match(route, /verifyObject\(objectKey, asset\.content_type, bucket\)/);
  assert.match(route, /verifyObject\(\s*asset\.recovery_object_key!?,\s*asset\.content_type,\s*asset\.recovery_bucket!?,?\s*\)/);
});

test("HLS media role requires a READY versioned package and live OCI Primary evidence only", () => {
  assert.match(route, /input\.role === "HLS"/);
  assert.match(route, /bridge_hls_package_resources/);
  assert.match(route, /bridge_hls_packages/);
  assert.match(route, /p\.status = 'READY'/);
  assert.match(route, /resource\.primary_bucket !== primaryBucket/);
  assert.match(route, /verifyObject\(resource\.primary_object_key/);
  assert.doesNotMatch(route.slice(route.indexOf('if (input.role === "HLS")'), route.indexOf("type AssetRow")), /ociRecoveryBucket\(\)|resource\.recovery_object_key|recoveryBucket/);
  assert.match(route, /rewriteBridgeHlsPlaylist/);
  assert.match(hlsMigration, /create table if not exists public\.bridge_hls_packages/i);
  assert.match(hlsMigration, /create table if not exists public\.bridge_hls_package_resources/i);
  assert.match(hlsMigration, /enable row level security/);
  assert.match(hlsMigration, /before update or delete on public\.bridge_hls_packages/i);
  assert.match(hlsMigration, /before insert or update or delete on public\.bridge_hls_package_resources/i);
  assert.match(route, /where r\.title_id = \$\{input\.bridgeTitleId[}] and r\.resource_id = \$\{input\.resourceId[}]/);
  assert.match(hlsMigration, /revoke all on table public\.bridge_hls_package_resources from public, anon, authenticated/i);
  assert.match(hlsMigration, /before insert or update on public\.bridge_hls_package_resources/i);
  assert.doesNotMatch(hlsMigration, /bridge_dit_ingest_files/);
});

test("HLS DIT workflow creates drafts, verifies OCI Primary and finalizes only after playlist graph validation", () => {
  const agent = readFileSync(new URL("./dit-agent.ts", import.meta.url), "utf8");
  assert.match(agent, /export const createHlsPackageDraft/);
  assert.match(agent, /export const requestHlsPackageResourceUpload/);
  assert.match(agent, /export const verifyHlsPackageResource/);
  assert.match(agent, /export const finalizeHlsPackage/);
  assert.match(agent, /verifyObjectSha256\(resource\.primary_object_key/);
  assert.match(agent, /recovery_bucket = null/);
  const hlsActions = agent.slice(agent.indexOf("export const requestHlsPackageResourceUpload"), agent.indexOf("export const revokeHlsPackage"));
  assert.doesNotMatch(hlsActions, /verifyObjectSha256\(recoveryKey|ociRecoveryBucket\(\)/);
  assert.match(agent, /rewriteBridgeHlsPlaylist/);
  assert.match(agent, /for \(const manifest of resources\.filter\(\(resource\) => resource\.resource_kind === "MANIFEST"\)\)/);
});


test("active publication window and title lifecycle are required for every media role", () => {
  const roles: LoopMediaRole[] = ["POSTER", "TRAILER", "MASTER", "HLS"];
  const active = {
    authorization_status: "AUTHORIZED",
    title_status: "LICENSED",
    revoked_at: null,
    approved_at: "2026-12-01T00:00:00.000Z",
    window_start: "2026-12-01T00:00:00.000Z",
    window_end: "2027-12-01T00:00:00.000Z",
  };
  const now = Date.parse("2026-12-17T00:00:00.000Z");
  for (const role of roles) {
    assert.equal(isLoopMediaRoleAuthorized(active, role, now), true);
    assert.equal(isLoopMediaRoleAuthorized({ ...active, authorization_status: "HOLD" }, role, now), false);
    assert.equal(isLoopMediaRoleAuthorized({ ...active, title_status: "PREPARING" }, role, now), false);
    assert.equal(isLoopMediaRoleAuthorized({ ...active, approved_at: null }, role, now), false);
    assert.equal(isLoopMediaRoleAuthorized({ ...active, window_start: "2026-12-18T00:00:00.000Z" }, role, now), false);
    assert.equal(isLoopMediaRoleAuthorized({ ...active, window_end: "2026-12-16T00:00:00.000Z" }, role, now), false);
    assert.equal(isLoopMediaRoleAuthorized({ ...active, window_start: "not-a-date" }, role, now), false);
  }
});

test("HLS requires a verified Loop-to-Bridge identity link and an active rental before resource lookup", () => {
  const identityGate = route.indexOf("bridge_loop_identity_links");
  const rentalGate = route.indexOf("loop_user_tvod_entitlements");
  const hlsResourceLookup = route.indexOf("bridge_hls_package_resources");
  assert.ok(identityGate >= 0 && rentalGate > identityGate && hlsResourceLookup > rentalGate);
  assert.match(route, /auth_user_id = \$\{input\.userId\}::uuid and verified_at is not null/);
  assert.match(route, /access_type = 'RENTAL'/);
  assert.match(route, /status = 'ACTIVE'/);
  assert.match(route, /expires_at > now\(\)/);
});
