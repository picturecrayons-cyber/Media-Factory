export const JANANAM_TITLE_ID = "cb8c141dc72d727a53a4f35d8851e100";
export const JANANAM_DOCUMENT_ID = "244744f621d05980138f7832729206e1";

export type JananamDocumentRecord = {
  id: string;
  owner_user_id: string;
  owner_account_type: string;
  owner_organization_id: string | null;
  created_by: string;
  file_name: string;
  content_type: string;
  byte_size: number | string | null;
  storage_key: string;
  status: string;
  revoked_at: string | Date | null;
  title_owner_user_id: string;
  title_owner_account_type: string;
  title_owner_organization_id: string | null;
  studio_scope_active: boolean;
};

export function isJananamDocumentRecordEligible(
  row: JananamDocumentRecord,
  actorUserId: string,
): boolean {
  const bytes = Number(row.byte_size);
  const contentType = row.content_type.split(";")[0]?.trim().toLowerCase();
  const ownerMatches =
    row.owner_user_id === row.title_owner_user_id &&
    row.owner_account_type === row.title_owner_account_type &&
    row.owner_organization_id === row.title_owner_organization_id;
  const accountScopeMatches =
    (row.owner_account_type === "independent_creator" &&
      row.owner_organization_id === null &&
      row.title_owner_organization_id === null) ||
    (row.owner_account_type === "studio" &&
      Boolean(row.owner_organization_id) &&
      row.studio_scope_active);
  return (
    row.id === JANANAM_DOCUMENT_ID &&
    row.status === "VERIFIED" &&
    row.revoked_at === null &&
    row.owner_user_id !== actorUserId &&
    row.created_by !== actorUserId &&
    ownerMatches &&
    accountScopeMatches &&
    contentType === "application/pdf" &&
    Number.isSafeInteger(bytes) &&
    bytes > 0 &&
    typeof row.storage_key === "string" &&
    row.storage_key.trim().length > 0 &&
    typeof row.file_name === "string" &&
    row.file_name.trim().length > 0
  );
}

export function isPdfResponseCompatible(
  contentTypeHeader: string | null,
  contentLengthHeader: string | null,
  expectedBytes: number,
): boolean {
  if (!contentTypeHeader || !contentLengthHeader) return false;
  const contentType = contentTypeHeader.split(";")[0]?.trim().toLowerCase();
  if (contentType !== "application/pdf") return false;
  if (!/^\d+$/.test(contentLengthHeader.trim())) return false;
  const actualBytes = Number(contentLengthHeader);
  return Number.isSafeInteger(actualBytes) && actualBytes === expectedBytes;
}

export function safePdfFilename(fileName: string): string {
  const cleaned = Array.from(fileName, (character) => {
    const code = character.charCodeAt(0);
    return character === "/" || character === "\\" || character === '"' || code <= 0x1f || code === 0x7f
      ? "_"
      : character;
  })
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
  const base = cleaned || "Jananam-rights-evidence.pdf";
  return /\.pdf$/i.test(base) ? base : `${base}.pdf`;
}

export function pdfContentDisposition(fileName: string): string {
  const safe = safePdfFilename(fileName);
  const ascii = safe.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}
