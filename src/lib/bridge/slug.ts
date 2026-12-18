/** Build the stable, human-readable slug used by every Bridge title intake path. */
export function buildBridgeTitleSlug(name: string, id: string, fallback = "title"): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${base || fallback}-${id.slice(0, 6)}`;
}
