/**
 * Service orders must use the service fulfilment path so invoice and ledger
 * records are created. Other payment purposes retain their existing handler.
 */
export function resolveCapturedPaymentFlow(
  purpose: string | null | undefined,
): "service_order" | "standard" {
  return purpose === "service_order" ? "service_order" : "standard";
}
