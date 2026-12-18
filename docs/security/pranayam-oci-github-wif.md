# Pranayam Production OCI verification — GitHub OIDC / RPST

This workflow is a separate, read-only replacement path for the legacy OCI API-key workflow. It is deliberately restricted to manual dispatch on `main`, the existing `bridge-production-storage-readonly` GitHub Environment, and the Pranayam 1947 title object prefix.

## Important security model

GitHub Actions requests an OIDC JWT. OCI Identity Domain validates the issuer and configured claims, then exchanges the JWT for a short-lived Resource Principal Session Token (RPST). The job generates an ephemeral proof-of-possession key pair in memory and uses the OCI Python SDK `EphemeralResourcePrincipalSigner`. No OCI user API private key, fingerprint, or user OCID is used by this workflow.

The OAuth confidential application client secret remains a GitHub Environment secret. It is not an OCI API signing key. Rotate it according to the organization's identity-domain policy.

## OCI Identity Domain setup required

An OCI Identity Domain administrator must create/confirm an OAuth confidential application allowed to perform token exchange and an Identity Propagation Trust with:

- Issuer: `https://token.actions.githubusercontent.com`
- Type: `JWT`
- Subject type: `Resource`
- Active: `true`
- Allow impersonation: `true`
- Impersonating resource: `githubactions`
- OAuth clients: only the dedicated confidential application's client ID
- Claim validations (exact values):
  - `repository` = `picturecrayons-cyber/Media-Factory`
  - `workflow_ref` = `picturecrayons-cyber/Media-Factory/.github/workflows/pranayam-oci-head-verification-wif.yml@refs/heads/main`
  - `environment` = `bridge-production-storage-readonly`
- Claim propagations: `ext_repository`, `ext_workflow_ref`, `ext_environment`

Configure the Identity Propagation Trust using Oracle's documented JWT issuer-validation flow. Verify that OCI resolves and validates GitHub's current OIDC signing keys for `https://token.actions.githubusercontent.com`; do not add undocumented trust fields or broaden trust to all repositories or branches. Confirm the exact claim names and values against a non-production test token before enabling Production access.

## Minimum OCI authorization

Grant the federated principal read-only access to objects in the one intended compartment and bucket. The policy must constrain:
- principal type to `identityfederateddomainapp`
- `request.principal.ext_repository` to `picturecrayons-cyber/Media-Factory`
- `request.principal.ext_workflow_ref` to the workflow ref above
- `request.principal.ext_environment` to `bridge-production-storage-readonly`
- target bucket to `bucket-20260526-1544`

Use the OCI policy syntax and resource/compartment names confirmed in the tenancy; do not grant tenancy-wide object access. Confirm that Object Storage HEAD requires only the selected read permission in this tenancy.

## GitHub Environment secrets

Add only these three values to `bridge-production-storage-readonly`:
- `OCI_WIF_DOMAIN_URL` — full Identity Domain base URL
- `OCI_WIF_CLIENT_ID` — confidential OAuth application's client ID
- `OCI_WIF_CLIENT_SECRET` — confidential OAuth application's client secret

Also ensure `PRODUCTION_OCI_NAMESPACE` exists in the same GitHub Environment and contains the verified OCI namespace; the previous failed runs showed the namespace secret was not reaching the legacy workflow. The legacy `PRODUCTION_OCI_TENANCY_OCID`, `PRODUCTION_OCI_USER_OCID`, `PRODUCTION_OCI_FINGERPRINT`, and `PRODUCTION_OCI_PRIVATE_KEY` are not read by this workflow.

## Execution and safety

1. Complete the OCI Identity Domain trust and narrowly scoped IAM policy.
2. Add the three GitHub Environment secrets above.
3. Confirm GitHub Environment deployment branch restrictions allow only `main` and require the intended reviewers.
4. Run this workflow manually from `main`.
5. Verify the OIDC exchange succeeds and the report contains 10 candidate results.

The script performs Object Storage `HEAD` calls only. It does not download media bodies, write objects, copy objects, delete objects, or update any database/title/rights/publication records. A successful HEAD proves object readability and reported size only; it does not prove checksum integrity, legal ownership, QC approval, HLS readiness, or publication eligibility.

## Upstream references

- Oracle OCI JWT-to-RPST token exchange documentation: https://docs.oracle.com/en-us/iaas/Content/Identity/api-getstarted/token_exchange_grant_type_workload_id-federation.htm
- Oracle OCI RPST release note: https://docs.oracle.com/en-us/iaas/releasenotes/identity/jwt_to_rpst_token_exchange_for_workload_identity_federation.htm
- Oracle Python SDK RPST signer: https://github.com/oracle/oci-python-sdk/blob/master/src/oci/auth/signers/ephemeral_resource_principals_signer.py
