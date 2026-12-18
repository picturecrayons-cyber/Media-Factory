/** Convert supported database date values to ISO 8601; return an empty string for absent/invalid values. */
export function safeIsoDate(value: string | Date | null | undefined): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : "";
}
