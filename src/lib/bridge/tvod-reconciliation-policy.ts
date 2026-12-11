export function splitProviderFeeAndTax(feePaise: number, taxPaise: number) {
  if (
    !Number.isSafeInteger(feePaise) || feePaise < 0 ||
    !Number.isSafeInteger(taxPaise) || taxPaise < 0 ||
    feePaise < taxPaise
  ) return null;
  return { feeExcludingTaxPaise: feePaise - taxPaise, taxPaise };
}
