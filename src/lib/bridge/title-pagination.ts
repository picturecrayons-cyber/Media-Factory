export const TITLE_PAGE_SIZE = 200;

export type TitleCursor = {
  createdAt: string;
  id: string;
};

export function encodeTitleCursor(cursor: TitleCursor): string {
  const createdAt = new Date(cursor.createdAt);
  if (!Number.isFinite(createdAt.getTime()) || !cursor.id.trim()) {
    throw new Error("Invalid title pagination cursor source");
  }
  return Buffer.from(JSON.stringify({ createdAt: cursor.createdAt, id: cursor.id }), "utf8").toString("base64url");
}

export function decodeTitleCursor(value: string | undefined): TitleCursor | null {
  if (!value) return null;
  if (value.length > 256 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error("Invalid title pagination cursor");
  }
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Partial<TitleCursor>;
    const createdAt = typeof parsed.createdAt === "string" ? new Date(parsed.createdAt) : null;
    if (!createdAt || !Number.isFinite(createdAt.getTime()) || typeof parsed.id !== "string" || !parsed.id.trim() || parsed.id.length > 128) {
      throw new Error("Invalid title pagination cursor");
    }
    return { createdAt: parsed.createdAt as string, id: parsed.id };
  } catch {
    throw new Error("Invalid title pagination cursor");
  }
}

/** Matches ORDER BY created_at DESC, id DESC with a strict keyset boundary. */
export function isTitleAfterCursor(row: TitleCursor, cursor: TitleCursor): boolean {
  return row.createdAt < cursor.createdAt || (row.createdAt === cursor.createdAt && row.id < cursor.id);
}
