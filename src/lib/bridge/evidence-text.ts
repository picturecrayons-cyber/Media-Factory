// Grant evidence is stored as JSON, so a field typed as text in the UI can
// arrive as an object in production. Jananam's saved evidence carries
// `scope` as a publication-scope object ({ destination, territories,
// languages, exploitationModels, windowStart, windowEnd,
// tvodRentalPriceInr }); rendering it directly crashed the Business page
// with React error #31 ("Objects are not valid as a React child").
// evidenceText() turns any stored evidence value into a readable string so
// no evidence shape can crash a page again.

const SCOPE_KEYS = new Set([
  "destination",
  "territories",
  "languages",
  "exploitationModels",
  "exploitationModel",
  "windowStart",
  "windowEnd",
  "tvodRentalPriceInr",
  "includedWithPlan",
]);

function label(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .toLowerCase();
}

function dateText(value: unknown): string {
  const text = evidenceText(value);
  if (!text) return "";
  const date = new Date(text);
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString() : text;
}

function scopeText(record: Record<string, unknown>): string {
  const parts: string[] = [];
  const destination = evidenceText(record.destination);
  if (destination) {
    parts.push(destination === "CRAYONS_LOOP" ? "Crayons Loop" : destination);
  }
  const territories = evidenceText(record.territories);
  if (territories) parts.push(territories);
  const languages = evidenceText(record.languages);
  if (languages) parts.push(languages);
  const models = evidenceText(record.exploitationModels ?? record.exploitationModel);
  if (models) parts.push(models);
  const start = dateText(record.windowStart);
  const end = dateText(record.windowEnd);
  if (start || end) parts.push(`${start || "…"} → ${end || "…"}`);
  if (typeof record.includedWithPlan === "boolean") {
    parts.push(record.includedWithPlan ? "Included with plan" : "Not included with plan");
  }
  const price = record.tvodRentalPriceInr;
  if (typeof price === "number" && Number.isFinite(price)) {
    parts.push(`Rent ₹${price}`);
  }
  for (const [key, value] of Object.entries(record)) {
    if (SCOPE_KEYS.has(key)) continue;
    const text = evidenceText(value);
    if (text) parts.push(`${label(key)}: ${text}`);
  }
  return parts.join(" · ");
}

export function evidenceText(value: unknown, depth = 0): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (depth > 4) return "";
  if (Array.isArray(value)) {
    return value
      .map((item) => evidenceText(item, depth + 1))
      .filter(Boolean)
      .join(", ");
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (Object.keys(record).some((key) => SCOPE_KEYS.has(key))) {
      return scopeText(record);
    }
    return Object.entries(record)
      .map(([key, item]) => {
        const text = evidenceText(item, depth + 1);
        return text ? `${label(key)}: ${text}` : "";
      })
      .filter(Boolean)
      .join(" · ");
  }
  return "";
}
