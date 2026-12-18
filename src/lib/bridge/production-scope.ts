// Canonical Production title scope used by the Super Admin and CMS surfaces.
// Keep this list in one place so dashboards and preflight cover identical title IDs.
export const PRODUCTION_TITLE_IDS: ReadonlySet<string> = new Set([
  "cb8c141dc72d727a53a4f35d8851e100",
  "f15e0a5385aaf8365f6ad730de747da0",
  "858f0ec5a11bc9acd2e9c20266541a3a",
]);

export function isProductionTitleId(titleId: string): boolean {
  return PRODUCTION_TITLE_IDS.has(titleId);
}
