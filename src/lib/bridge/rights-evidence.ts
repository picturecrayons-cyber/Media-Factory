export const RIGHTS_EVIDENCE_MAX_BYTES = 25 * 1024 * 1024;

const RIGHTS_EVIDENCE_TYPES = new Map([
  [".pdf", "application/pdf"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
]);

export function validateRightsEvidenceFile(input: {
  filename: string;
  contentType: string;
  byteSize: number;
}): { ok: true } | { ok: false; message: string } {
  if (!Number.isSafeInteger(input.byteSize) || input.byteSize <= 0 || input.byteSize > RIGHTS_EVIDENCE_MAX_BYTES) {
    return { ok: false, message: "Rights evidence must be a non-empty PDF or image no larger than 25 MB." };
  }
  const extension = input.filename.slice(input.filename.lastIndexOf(".")).toLowerCase();
  const expectedType = RIGHTS_EVIDENCE_TYPES.get(extension);
  if (!expectedType || expectedType !== input.contentType.toLowerCase()) {
    return { ok: false, message: "Rights evidence must be a PDF, PNG or JPEG file with a matching file type." };
  }
  return { ok: true };
}
