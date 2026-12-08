import test from "node:test";
import assert from "node:assert/strict";
import { extractPdfText } from "./pdf-text-extraction.server.ts";

function pdfWithStream(stream: string) {
  return new Uint8Array(Buffer.from(
    "%PDF-1.4\n1 0 obj\n<< /Length " + Buffer.byteLength(stream) + " >>\nstream\n" +
    stream + "\nendstream\nendobj\n%%EOF",
    "latin1",
  ));
}

test("extracts readable text from a PDF text layer", () => {
  const result = extractPdfText(pdfWithStream("BT /F1 12 Tf (Ownership declaration for Malayalakkara Residency.) Tj ET"));
  assert.equal(result.status, "TEXT_EXTRACTED");
  assert.match(result.text, /Ownership declaration/);
});

test("flags image-only PDFs for OCR instead of treating them as reviewed", () => {
  const result = extractPdfText(pdfWithStream("q 0 0 100 100 re f Q"));
  assert.equal(result.status, "OCR_REQUIRED");
  assert.equal(result.text, "");
});

test("rejects non-PDF data", () => {
  assert.throws(() => extractPdfText(new Uint8Array(Buffer.from("not a pdf"))), /valid PDF/);
});
