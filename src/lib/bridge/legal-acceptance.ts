export const BRIDGE_TERMS_VERSION = "2026-11-27";
export const BRIDGE_PRIVACY_VERSION = "2026-11-27";

export type SignupLegalAcceptance = {
  termsVersion: typeof BRIDGE_TERMS_VERSION;
  privacyVersion: typeof BRIDGE_PRIVACY_VERSION;
  clientAcknowledgedAt: string;
};

export function normalizeSignupLegalAcceptance(value: unknown): SignupLegalAcceptance | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (
    input.termsAccepted !== true ||
    input.privacyAccepted !== true ||
    input.termsVersion !== BRIDGE_TERMS_VERSION ||
    input.privacyVersion !== BRIDGE_PRIVACY_VERSION ||
    typeof input.clientAcknowledgedAt !== "string"
  ) return null;

  const acknowledgedAt = new Date(input.clientAcknowledgedAt);
  if (!Number.isFinite(acknowledgedAt.getTime())) return null;

  return {
    termsVersion: BRIDGE_TERMS_VERSION,
    privacyVersion: BRIDGE_PRIVACY_VERSION,
    clientAcknowledgedAt: acknowledgedAt.toISOString(),
  };
}
