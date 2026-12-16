import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { randomUUID, createHash } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { requireVerifiedActor } from "./session";
import { assertNotDevUser } from "./guards";

const MAX_PDF_BYTES = 50 * 1024 * 1024;
const safeName = (value: string) => value.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 180) || "document.pdf";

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
    const rows = await sql<{ id: string }>`
      insert into bridge_network_submission_documents
        (submission_id, owner_user_id, original_name, object_key, content_type, byte_size, sha256, verification_status)
      values
        (${data.submissionId}, ${actor.userId}, ${safeName(data.fileName)}, ${data.objectKey},
         'application/pdf', ${bytes.byteLength}, ${sha256}, 'VERIFIED')
      returning id
    `;
    return { documentId: rows[0]?.id, byteSize: bytes.byteLength, sha256, verificationStatus: "VERIFIED" as const };
  });

export const getNetworkSubmissionPdfDownload = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ documentId: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    const sql = await getSql();
    const rows = await sql<{ object_key: string; owner_user_id: string; owner_organization_id: string | null; submission_id: string }>`
      select d.object_key, d.owner_user_id, t.owner_organization_id, d.submission_id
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
    const { signDownload } = await import("./oci-object-storage.server");
    const signed = await signDownload({ key: doc.object_key, expiresIn: 120 });
    return { downloadUrl: signed.url, expiresInSeconds: 120 };
  });
