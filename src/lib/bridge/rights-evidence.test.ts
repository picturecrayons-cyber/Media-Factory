import assert from "node:assert/strict";
import test from "node:test";
import { validateRightsEvidenceFile, RIGHTS_EVIDENCE_MAX_BYTES } from "./rights-evidence.ts";

test("accepts verified PDF and image evidence types", () => {
  assert.deepEqual(validateRightsEvidenceFile({ filename: "chain-of-title.pdf", contentType: "application/pdf", byteSize: 1024 }), { ok: true });
  assert.deepEqual(validateRightsEvidenceFile({ filename: "ownership.png", contentType: "image/png", byteSize: 2048 }), { ok: true });
  assert.deepEqual(validateRightsEvidenceFile({ filename: "agreement.JPG", contentType: "image/jpeg", byteSize: 4096 }), { ok: true });
});

test("rejects mismatched file types and oversized evidence", () => {
  assert.equal(validateRightsEvidenceFile({ filename: "chain-of-title.pdf", contentType: "image/png", byteSize: 1024 }).ok, false);
  assert.equal(validateRightsEvidenceFile({ filename: "agreement.exe", contentType: "application/octet-stream", byteSize: 1024 }).ok, false);
  assert.equal(validateRightsEvidenceFile({ filename: "agreement.pdf", contentType: "application/pdf", byteSize: RIGHTS_EVIDENCE_MAX_BYTES + 1 }).ok, false);
  assert.equal(validateRightsEvidenceFile({ filename: "empty.pdf", contentType: "application/pdf", byteSize: 0 }).ok, false);
});
