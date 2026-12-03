export type DitVaultPolicyConfig = {
  tenancy: string | undefined;
  user: string | undefined;
  region: string | undefined;
  privateKeyConfigured: boolean;
  bucket: string | undefined;
  prefix: string | undefined;
  policyVerified: boolean;
  policyScope: string | undefined;
};

export function ditVaultPolicyReady(input: {
  primary: DitVaultPolicyConfig;
  recovery: DitVaultPolicyConfig;
}): boolean {
  const { primary, recovery } = input;
  const configured = (vault: DitVaultPolicyConfig) =>
    Boolean(vault.tenancy && vault.user && vault.region && vault.privateKeyConfigured && vault.bucket && vault.prefix &&
      vault.policyVerified && vault.policyScope === `${vault.bucket}/${vault.prefix}`);
  return configured(primary) && configured(recovery) &&
    primary.user !== recovery.user &&
    primary.bucket !== recovery.bucket &&
    primary.prefix !== recovery.prefix;
}
