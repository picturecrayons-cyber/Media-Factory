import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { loadTitle } from "./titles";
import { canReadTitle, canReadLegalReviewData } from "./rbac";
import { writeAudit } from "./audit";
import { extractPdfText } from "./pdf-text-extraction.server";

/**
 * Returns a short-lived, server-authorized read URL for a private Production
 * document that is linked to a canonical Bridge asset. The browser never
 * receives an OCI object key or credentials. This is a document-access action,
 * not a legal approval or rights-state transition.
 */
export const requestProductionDocumentReview = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    titleId: z.string().min(8),
    productionAssetId: z.string().uuid(),
  }))
  .handler(async ({ context, data }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    if (!canReadLegalReviewData(actor)) throw new Error("Legal evidence access is restricted to authorized internal reviewers");
    const title = await loadTitle(data.titleId);
    if (!title || !canReadTitle(actor, title)) throw new Error("Not found");

    const sql = await getSql();
    const rows = await sql<{
      production_asset_id: string;
      file_name: string;
      file_size: number | string;
      content_type: string | null;
      source_asset_id: string;
      source_key: string;
      source_byte_size: number | string | null;
      source_content_type: string | null;
      storage_business_state: string | null;
      restore_state: string | null;
    }>`
      select
        pa.id as production_asset_id,
        pa.file_name,
        pa.file_size,
        pa.content_type,
        source.id as source_asset_id,
        source.s3_key as source_key,
        source.byte_size as source_byte_size,
        source.content_type as source_content_type,
        source.storage_business_state,
        source.restore_state
      from bridge_production_assets pa
      join bridge_assets source
        on source.id = pa.tags->>'source_asset_id'
       and source.title_id = pa.title_id
      where pa.id = ${data.productionAssetId}
        and pa.title_id = ${title.id}
        and pa.category = 'documents'
        and pa.tags->>'link_type' = 'metadata_reference'
        and pa.tags->>'source_table' = 'bridge_assets'
        and coalesce(source.byte_size, 0) > 0
      limit 1
    `;
    const asset = rows[0];
    if (!asset) throw new Error("Verified linked document not found");

    if (asset.storage_business_state !== "ACTIVE" || asset.restore_state !== "READY") {
      throw new Error("Document storage is not currently readable; no review URL was issued");
    }
    if (!asset.content_type?.toLowerCase().includes("pdf") &&
        !asset.source_content_type?.toLowerCase().includes("pdf")) {
      throw new Error("Only PDF evidence can be opened in the legal document reviewer");
    }

    const { verifyObject, signDownload, fetchObjectResponse } = await import("./oci-object-storage.server");
    const object = await verifyObject(asset.source_key, asset.source_content_type);
    if (Number(asset.source_byte_size) !== object.byteSize ||
        Number(asset.file_size) !== object.byteSize) {
      throw new Error("Stored document size does not match its verified Bridge asset reference");
    }
    const pdfResponse = await fetchObjectResponse(asset.source_key);
    if (!pdfResponse.ok || !pdfResponse.body) throw new Error(`Private PDF fetch failed (${pdfResponse.status})`);
    const pdfBytes = new Uint8Array(await pdfResponse.arrayBuffer());
    if (pdfBytes.byteLength !== object.byteSize) throw new Error("PDF bytes changed during secure review fetch");
    const extraction = extractPdfText(pdfBytes);
    const signed = await signDownload({ key: asset.source_key, expiresIn: 300 });
    await writeAudit({
      actorUserId: actor.userId,
      action: "legal_evidence.document_opened",
      entityType: "bridge_production_asset",
      entityId: asset.production_asset_id,
      metadata: {
        titleId: title.id,
        sourceAssetId: asset.source_asset_id,
        byteSize: object.byteSize,
        contentType: object.contentType,
        extractionStatus: extraction.status,
        extractedCharacterCount: extraction.characterCount,
      },
    });
    return {
      fileName: asset.file_name,
      contentType: object.contentType || asset.content_type || "application/pdf",
      byteSize: object.byteSize,
      expiresInSeconds: 300,
      extractionStatus: extraction.status,
      extractedText: extraction.text,
      extractionNote: extraction.status === "OCR_REQUIRED"
        ? "No usable text layer was found. OCR is required; do not treat this as a completed legal review."
        : "Text layer extracted for reviewer assistance only; legal conclusions require human verification.",
      url: signed.url,
    };
  });
