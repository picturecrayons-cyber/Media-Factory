import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  JANANAM_DOCUMENT_ID,
  isJananamDocumentRecordEligible,
  isPdfResponseCompatible,
  pdfContentDisposition,
} from "./creator-document-download.ts";

const validRecord = () => ({
  id: JANANAM_DOCUMENT_ID,
  owner_user_id: "creator-owner",
  owner_account_type: "independent_creator",
  owner_organization_id: null,
  file_name: "Jananam agreement.pdf",
  content_type: "application/pdf",
  byte_size: 2048,
  storage_key: "private/opaque/object-key",
  status: "VERIFIED",
  revoked_at: null,
  title_owner_user_id: "creator-owner",
  title_owner_account_type: "independent_creator",
  title_owner_organization_id: null,
  studio_scope_active: false,
});

describe("private Creator Document download guards", () => {
  it("accepts only the fixed, verified, title-owner-matched PDF", () => {
    assert.equal(isJananamDocumentRecordEligible(validRecord()), true);
  });

  it("rejects another document, unverified or revoked documents", () => {
    assert.equal(isJananamDocumentRecordEligible({ ...validRecord(), id: "another-document" }), false);
    assert.equal(isJananamDocumentRecordEligible({ ...validRecord(), status: "PENDING_UPLOAD" }), false);
    assert.equal(isJananamDocumentRecordEligible({ ...validRecord(), revoked_at: "2026-12-01T00:00:00Z" }), false);
  });

  it("rejects owner and account-scope mismatches", () => {
    assert.equal(isJananamDocumentRecordEligible({ ...validRecord(), owner_user_id: "other-owner" }), false);
    assert.equal(isJananamDocumentRecordEligible({ ...validRecord(), owner_account_type: "studio" }), false);
    assert.equal(
      isJananamDocumentRecordEligible({
        ...validRecord(),
        owner_account_type: "studio",
        title_owner_account_type: "studio",
        owner_organization_id: "org-a",
        title_owner_organization_id: "org-a",
        studio_scope_active: false,
      }),
      false,
    );
    assert.equal(
      isJananamDocumentRecordEligible({
        ...validRecord(),
        owner_account_type: "studio",
        title_owner_account_type: "studio",
        owner_organization_id: "org-a",
        title_owner_organization_id: "org-a",
        studio_scope_active: true,
      }),
      true,
    );
  });

  it("rejects invalid PDF metadata and missing private object keys", () => {
    assert.equal(isJananamDocumentRecordEligible({ ...validRecord(), content_type: "text/plain" }), false);
    assert.equal(isJananamDocumentRecordEligible({ ...validRecord(), byte_size: 0 }), false);
    assert.equal(isJananamDocumentRecordEligible({ ...validRecord(), byte_size: Number.MAX_SAFE_INTEGER + 1 }), false);
    assert.equal(isJananamDocumentRecordEligible({ ...validRecord(), storage_key: " " }), false);
  });

  it("requires exact upstream PDF content type and byte length", () => {
    assert.equal(isPdfResponseCompatible("application/pdf", "2048", 2048), true);
    assert.equal(isPdfResponseCompatible("application/pdf; charset=binary", "2048", 2048), true);
    assert.equal(isPdfResponseCompatible("application/octet-stream", "2048", 2048), false);
    assert.equal(isPdfResponseCompatible("application/pdf", "2047", 2048), false);
    assert.equal(isPdfResponseCompatible("application/pdf", null, 2048), false);
  });

  it("sanitizes download filenames against header injection", () => {
    const header = pdfContentDisposition('legal"\\r\\nX-Evil: yes.pdf');
    assert.equal(header.startsWith('attachment; filename="'), true);
    assert.equal(header.includes("\\r"), false);
    assert.equal(header.includes("\\n"), false);
    assert.equal(header.includes("X-Evil:"), false);
  });
});
