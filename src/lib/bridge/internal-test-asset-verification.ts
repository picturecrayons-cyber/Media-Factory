import { createServerFn } from "@tanstack/react-start";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertPermission } from "@/lib/bridge/rbac";
import { requireVerifiedActor } from "@/lib/bridge/session";
import { assertNotDevUser } from "@/lib/bridge/guards";
import { writeAudit } from "@/lib/bridge/audit";
import { verifyTestingObject } from "@/lib/bridge/oci-object-storage.server";

const TESTING_SUPABASE_PROJECT = "jbymleftneggcgutlcqu";
const ALLOWED_PREFIXES = ["bridge-testing/", "bridge-testing-recovery/"] as const;

type AssetVerificationResult = {
  assetId: string;
  status: "Unable to Check" | "Missing" | "Mismatch" | "Verified";
  expectedByteSize: number | null;
  observedByteSize: number | null;
  expectedContentType: string | null;
  observedContentType: string | null;
  detail: string;
};

function assertTestingBoundary() {
  if (process.env.VERCEL_ENV !== "preview" || process.env.BRIDGE_DATABASE_TARGET !== "staging") {
    throw new Error("Asset verification is available only on the isolated STAGING Preview.");
  }
  let projectRef = "";
  try {
    projectRef = new URL(process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "").hostname.split(".")[0] || "";
  } catch {
    throw new Error("Testing Supabase URL is unavailable; verification is disabled.");
  }
  if (projectRef !== TESTING_SUPABASE_PROJECT) {
    throw new Error("Preview database does not match the approved Testing Supabase project.");
  }
  const required = [
    "BRIDGE_TESTING_OCI_TENANCY_OCID",
    "BRIDGE_TESTING_OCI_USER_OCID",
    "BRIDGE_TESTING_OCI_FINGERPRINT",
    "BRIDGE_TESTING_OCI_PRIVATE_KEY",
    "BRIDGE_TESTING_OCI_REGION",
    "BRIDGE_TESTING_OCI_BUCKET_NAME",
  ];
  if (required.some((name) => !process.env[name]?.trim())) {
    throw new Error("Separate Testing-only OCI credentials are not configured; verification is disabled.");
  }
}

export const verifyInternalTestRecordAssets = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ titleId: z.string().min(8).max(160) }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "admin" && actor.internalRole !== "super_admin") {
      throw new Error("Forbidden");
    }
    assertPermission(actor, "title.internal_test.manage");
    assertTestingBoundary();

    const sql = await getSql();
    const titleRows = await sql<{ id: string; name: string }>`
      select id, name from bridge_titles
      where id = ${data.titleId} and is_internal_test = true
      limit 1
    `;
    const title = titleRows[0];
    if (!title) throw new Error("Internal test record not found");

    const assets = await sql<{
      id: string; s3_key: string; content_type: string | null; byte_size: number | null;
    }>`
      select id, s3_key, content_type, byte_size
      from bridge_assets where title_id = ${title.id}
      order by id
      limit 500
    `;
    const runId = randomUUID();
    const checkedAt = new Date().toISOString();
    const results: AssetVerificationResult[] = [];

    for (const asset of assets) {
      const key = asset.s3_key;
      if (!key || !ALLOWED_PREFIXES.some((prefix) => key.startsWith(prefix))) {
        results.push({
          assetId: asset.id, status: "Unable to Check" as const,
          expectedByteSize: asset.byte_size == null ? null : Number(asset.byte_size),
          observedByteSize: null, expectedContentType: asset.content_type, observedContentType: null,
          detail: "Object key is outside the approved Testing prefixes.",
        });
        continue;
      }
      try {
        const object = await verifyTestingObject(key);
        if (!object.exists) {
          results.push({
            assetId: asset.id, status: "Missing" as const,
            expectedByteSize: asset.byte_size == null ? null : Number(asset.byte_size),
            observedByteSize: null, expectedContentType: asset.content_type, observedContentType: null,
            detail: "OCI returned 404 for the object.",
          });
          continue;
        }
        const expectedSize = asset.byte_size == null ? null : Number(asset.byte_size);
        const sizeMismatch = expectedSize !== null && expectedSize !== object.byteSize;
        const typeMismatch = Boolean(asset.content_type && asset.content_type !== object.contentType);
        const mismatch = sizeMismatch || typeMismatch;
        results.push({
          assetId: asset.id, status: mismatch ? "Mismatch" as const : "Verified" as const,
          expectedByteSize: expectedSize, observedByteSize: object.byteSize,
          expectedContentType: asset.content_type, observedContentType: object.contentType,
          detail: mismatch ? "OCI metadata differs from the linked database metadata." : "Object exists; available metadata checked.",
        });
      } catch {
        results.push({
          assetId: asset.id, status: "Unable to Check" as const,
          expectedByteSize: asset.byte_size == null ? null : Number(asset.byte_size),
          observedByteSize: null, expectedContentType: asset.content_type, observedContentType: null,
          detail: "OCI verification could not be completed. Check Testing credentials and OCI access.",
        });
      }
    }

    await sql.transaction(async (tx) => {
      if (results.length === 0) {
        await tx`
          insert into bridge_internal_test_asset_verifications
            (run_id, title_id, asset_id, object_key, status, checked_by, checked_at, detail)
          values (${runId}, ${title.id}, null, null, 'NO_ASSETS', ${actor.userId}, ${checkedAt}, 'No linked assets were found.')
        `;
      }
      for (let index = 0; index < assets.length; index += 1) {
        const asset = assets[index];
        const result = results[index];
        const keyAllowed = Boolean(asset.s3_key && ALLOWED_PREFIXES.some((prefix) => asset.s3_key.startsWith(prefix)));
        await tx`
          insert into bridge_internal_test_asset_verifications
            (run_id, title_id, asset_id, object_key, status, expected_byte_size, observed_byte_size,
             expected_content_type, observed_content_type, checked_by, checked_at, detail)
          values (
            ${runId}, ${title.id}, ${asset.id}, ${keyAllowed ? asset.s3_key : null}, ${result.status},
            ${result.expectedByteSize}, ${result.observedByteSize}, ${result.expectedContentType},
            ${result.observedContentType}, ${actor.userId}, ${checkedAt}, ${result.detail}
          )
        `;
      }
      await writeAudit({
        actorUserId: actor.userId,
        action: "title.internal_test.assets_verified",
        entityType: "bridge_title",
        entityId: title.id,
        metadata: {
          runId, assetCount: assets.length, checkedAt,
          counts: results.reduce<Record<string, number>>((counts, result) => {
            counts[result.status] = (counts[result.status] || 0) + 1;
            return counts;
          }, {}),
        },
      }, tx);
    });

    return { runId, titleId: title.id, titleName: title.name, checkedAt, results };
  });
