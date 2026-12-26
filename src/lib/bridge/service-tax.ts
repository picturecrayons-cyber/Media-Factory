/**
 * Service tax applicability must be explicitly configured for the service.
 * The current bridge_tax_rates schema has no service/tax classification,
 * therefore generic active INR rows must never be applied to arbitrary quotes.
 */
export type ServiceTaxConfiguration = {
  id: string;
  rate_percent: number;
  service_code: string | null;
};

export function requireServiceTaxConfiguration(
  rows: ServiceTaxConfiguration[],
  serviceCodes: string[],
): ServiceTaxConfiguration {
  const requested = new Set(serviceCodes);
  const applicable = rows.filter(
    (row) => row.service_code !== null && requested.has(row.service_code),
  );

  if (applicable.length !== 1) {
    throw new Error("TAX_CONFIGURATION_REQUIRED: explicit service tax mapping is required");
  }

  return applicable[0];
}
