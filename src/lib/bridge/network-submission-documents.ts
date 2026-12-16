import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { randomUUID, createHash } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";
import { bridgeEnv } from "./env";

const MAX_PDF_BYTES = 50 * 1024 * 1024;
const safeName = (value: string) => value.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 180) || "document.pdf";

type MalwareScanStatus = "CLEAN" | "INFECTED" | "ERROR" | "NOT_CONFIGURED";

async function scanUploadedPdf(bytes: Uint8Array, sha256: string): Promise<{
  status: MalwareScanStatus;
  provider: string | null;
  scannedAt: Date | null;
}> {
  const endpointValue = bridgeEnv.malwareScannerUrl();
  const token = bridgeEnv.malwareScannerToken();
  if (!endpointValue || !token) {
    return { status: "NOT_CONFIGURED", provider: null, scannedAt: null };
  }

  const scannedAt = new Date();
  try {
    const endpoint = new URL(endpointValue);
    if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password) {
      throw new Error("Scanner endpoint must use HTTPS without embedded credentials");
    }
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/pdf",
        "x-content-sha256": sha256,
      },
      body: new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)], { type: "application/pdf" }),
      redirect: "error",
      signal: AbortSignal.timeout(45_000),
    });
    if (!response.ok) {
      return { status: "ERROR", provider: "CONFIGURED_HTTP_SCANNER", scannedAt };
    }
    const result = await response.json() as { status?: string; engine?: string };
    const provider = (result.engine || "CONFIGURED_HTTP_SCANNER")
      .replace(/[^a-zA-Z0-9 ._-]/g, "")
      .slice(0, 80);
    if (result.status === "clean") return { status: "CLEAN", provider, scannedAt };
    if (result.status === "infected") return { status: "INFECTED", provider, scannedAt };
    return { status: "ERROR", provider, scannedAt };
  } catch {
    return { status: "ERROR", provider: "CONFIGURED_HTTP_SCANNER", scannedAt };
  }
}

async function ownedSubmission(sql: Awaited<ReturnType<typeof getSql>>, submissionId: string, userId: string, organizationId?: string | null) {
  const rows = await sql<{ id: string; title_id: string }>`
    select s.id, s.title_id
    from bridge_story_concept_submissions s
    join bridge_titles t on t.id = s.title_id
    where s.id = ${submissionId}
      and (t.owner_user_id = ${userId}
        or (t.owner_account_type = 'studio' and t.owner_organization_id = ${organizationId ?? null}))
    limit 1
  `;
  if (!rows[0]) throw new Error("Submission not found");
  return rows[0];
}

export const createNetworkSubmissionPdfUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    submissionId: z.string().uuid(),
    fileName: z.string().min(1).max(240),
    byteSize: z.number().int().positive().max(MAX_PDF_BYTES),
    contentType: z.literal("application/pdf"),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole) throw new Error("Creator or Studio account required");
    const sql = await getSql();
    await ownedSubmission(sql, data.submissionId, actor.userId, actor.organizationId);
    const objectKey = `network-submissions/${actor.userId}/${data.submissionId}/${randomUUID()}.pdf`;
    const { signUpload } = await import("./oci-object-storage.server");
    const signed = await signUpload({ key: objectKey, contentType: "application/pdf", expiresIn: 900 });
    return { uploadUrl: signed.url, method: signed.method, objectKey, expiresInSeconds: 900, requiredContentType: "application/pdf" };
  });

export const confirmNetworkSubmissionPdfUpload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    submissionId: z.string().uuid(),
    objectKey: z.string().min(20).max(700),
    fileName: z.string().min(1).max(240),
    byteSize: z.number().int().positive().max(MAX_PDF_BYTES),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole) throw new Error("Creator or Studio account required");
    const prefix = `network-submissions/${actor.userId}/${data.submissionId}/`;
    if (!data.objectKey.startsWith(prefix) || !data.objectKey.endsWith(".pdf")) throw new Error("Invalid private document key");
    const sql = await getSql();
    await ownedSubmission(sql, data.submissionId, actor.userId, actor.organizationId);
    const { verifyObject, signDownload } = await import("./oci-object-storage.server");
    const verified = await verifyObject(data.objectKey, "application/pdf");
    if (verified.byteSize !== data.byteSize || verified.byteSize > MAX_PDF_BYTES) throw new Error("PDF size verification failed");
    const download = await signDownload({ key: data.objectKey, expiresIn: 120 });
    const response = await fetch(download.url, { method: "GET", redirect: "error", signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error("Private PDF verification download failed");
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength !== data.byteSize || new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") {
      throw new Error("Uploaded file is not a valid PDF");
    }
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const malwareScan = await scanUploadedPdf(bytes, sha256);
    const rows = await sql<{ id: string }>`
      insert into bridge_network_submission_documents
        (submission_id, owner_user_id, original_name, object_key, content_type, byte_size, sha256,
         verification_status, malware_scan_status, malware_scan_provider, malware_scanned_at)
      values
        (${data.submissionId}, ${actor.userId}, ${safeName(data.fileName)}, ${data.objectKey},
         'application/pdf', ${bytes.byteLength}, ${sha256}, 'PENDING',
         ${malwareScan.status}, ${malwareScan.provider}, ${malwareScan.scannedAt})
      returning id
    `;
    return { documentId: rows[0]?.id, byteSize: bytes.byteLength, sha256, verificationStatus: "PENDING" as const, malwareScanStatus: malwareScan.status };
  });

export const getNetworkSubmissionPdfDownload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ documentId: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const rows = await sql<{ object_key: string; owner_user_id: string; owner_organization_id: string | null; submission_id: string; malware_scan_status: string }>`
      select d.object_key, d.owner_user_id, t.owner_organization_id, d.submission_id, d.malware_scan_status
      from bridge_network_submission_documents d
      join bridge_story_concept_submissions s on s.id = d.submission_id
      join bridge_titles t on t.id = s.title_id
      where d.id = ${data.documentId}
      limit 1
    `;
    const doc = rows[0];
    if (!doc) throw new Error("Document not found");
    const isOwner = doc.owner_user_id === actor.userId;
    const isStudioMember = actor.accountType === "studio" && !actor.internalRole && Boolean(actor.organizationId) && actor.organizationId === doc.owner_organization_id;
    if (!isOwner && !isStudioMember && actor.internalRole !== "super_admin") throw new Error("Forbidden");
    if (doc.malware_scan_status !== "CLEAN") throw new Error("This PDF is unavailable until automated malware scanning reports CLEAN.");
    const { signDownload } = await import("./oci-object-storage.server");
    const signed = await signDownload({ key: doc.object_key, expiresIn: 120 });
    return { downloadUrl: signed.url, expiresInSeconds: 120 };
  });


export const listNetworkSubmissionDocumentsForReview = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ submissionId: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Super Admin access required");
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      original_name: string;
      byte_size: number;
      sha256: string | null;
      verification_status: "PENDING" | "VERIFIED" | "REJECTED";
      malware_scan_status: MalwareScanStatus;
      malware_scan_provider: string | null;
      malware_scanned_at: string | Date | null;
      reviewed_by: string | null;
      reviewed_at: string | Date | null;
      review_note: string | null;
      created_at: string | Date;
    }>`
      select id, original_name, byte_size, sha256, verification_status,
             malware_scan_status, malware_scan_provider, malware_scanned_at,
             reviewed_by, reviewed_at, review_note, created_at
      from bridge_network_submission_documents
      where submission_id = ${data.submissionId}
      order by created_at asc
    `;
    return { documents: rows };
  });

export const reviewNetworkSubmissionPdf = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    documentId: z.string().uuid(),
    decision: z.enum(["VERIFIED", "REJECTED"]),
    note: z.string().max(2000).optional(),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (actor.internalRole !== "super_admin") throw new Error("Super Admin access required");
    if (data.decision === "REJECTED" && !data.note?.trim()) {
      throw new Error("A reason is required when rejecting a document");
    }
    const sql = await getSql();
    const reviewed = await sql.transaction(async (tx) => {
      const existing = await tx<{
        id: string;
        submission_id: string;
        verification_status: string;
        malware_scan_status: string;
      }>`
        select id, submission_id, verification_status, malware_scan_status
        from bridge_network_submission_documents
        where id = ${data.documentId}
        for update
      `;
      const doc = existing[0];
      if (!doc) throw new Error("Document not found");
      if (doc.verification_status !== "PENDING") {
        throw new Error("Only pending documents can be reviewed");
      }
      if (data.decision === "VERIFIED" && doc.malware_scan_status !== "CLEAN") {
        throw new Error("Automated malware scan must report CLEAN before a PDF can be verified");
      }
      const rows = await tx<{ id: string; verification_status: string }>`
        update bridge_network_submission_documents
        set verification_status = ${data.decision},
            reviewed_by = ${actor.userId},
            reviewed_at = now(),
            review_note = ${data.note?.trim() || null}
        where id = ${data.documentId} and verification_status = 'PENDING'
        returning id, verification_status
      `;
      if (!rows[0]) throw new Error("Document review could not be saved");
      await tx`
        insert into bridge_network_submission_events
          (submission_id, actor_user_id, action, from_status, to_status, reason, metadata)
        values
          (${doc.submission_id}, ${actor.userId}, 'DOCUMENT_REVIEWED',
           ${doc.verification_status}, ${data.decision}, ${data.note?.trim() || null},
           jsonb_build_object('documentId', ${data.documentId}))
      `;
      return rows[0];
    });
    return { document: reviewed };
  });
