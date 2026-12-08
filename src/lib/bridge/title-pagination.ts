export const TITLE_PAGE_SIZE = 200;

export type TitleCursor = {
  updatedAt: string;
  id: string;
};

export function encodeTitleCursor(cursor: TitleCursor): string {
  const updatedAt = new Date(cursor.updatedAt);
  if (!Number.isFinite(updatedAt.getTime()) || !cursor.id.trim()) {
    throw new Error("Invalid title pagination cursor source");
  }
  return Buffer.from(JSON.stringify({ updatedAt: cursor.updatedAt, id: cursor.id }), "utf8").toString("base64url");
}

export function decodeTitleCursor(value: string | undefined): TitleCursor | null {
  if (!value) return null;
  if (value.length > 256 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error("Invalid title pagination cursor");
  }
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Partial<TitleCursor>;
    const updatedAt = typeof parsed.updatedAt === "string" ? new Date(parsed.updatedAt) : null;
    if (!updatedAt || !Number.isFinite(updatedAt.getTime()) || typeof parsed.id !== "string" || !parsed.id.trim() || parsed.id.length > 128) {
      throw new Error("Invalid title pagination cursor");
    }
    return { updatedAt: parsed.updatedAt as string, id: parsed.id };
  } catch {
    throw new Error("Invalid title pagination cursor");
  }
}

/** Matches ORDER BY updated_at DESC, id DESC with a strict keyset boundary. */
export function isTitleAfterCursor(row: TitleCursor, cursor: TitleCursor): boolean {
  return row.updatedAt < cursor.updatedAt || (row.updatedAt === cursor.updatedAt && row.id < cursor.id);
}
