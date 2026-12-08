# OCI Primary/Recovery read-only evidence inventory

This workflow is an evidence collector only. It does not deploy application code or change OCI resources.

## Fixed targets
- Primary: `bucket-20260526-1544`
- Recovery candidate: `crayons-bridge-recovery`
- Region: `ap-mumbai-1`
- GitHub environment: `bridge-production-storage-readonly`

## Required protected environment secrets
Existing Primary credentials:
- `PRODUCTION_OCI_TENANCY_OCID`
- `PRODUCTION_OCI_USER_OCID`
- `PRODUCTION_OCI_FINGERPRINT`
- `PRODUCTION_OCI_PRIVATE_KEY`
- `PRODUCTION_OCI_NAMESPACE`

Separate Recovery principal (must be a distinct OCI user):
- `PRODUCTION_OCI_RECOVERY_USER_OCID`
- `PRODUCTION_OCI_RECOVERY_FINGERPRINT`
- `PRODUCTION_OCI_RECOVERY_PRIVATE_KEY`

Encrypted evidence recipient:
- `PRODUCTION_OCI_EVIDENCE_RECIPIENT_PUBLIC_KEY` — PEM-encoded RSA public key. The corresponding private key must remain with the authorized evidence recipient and must never be committed or pasted into chat.

The workflow checks that required secret values are present at run time without printing them. The GitHub connector cannot inspect environment protection rules or secret-presence metadata in advance. Configure required reviewers and restrict environment deployment branches in GitHub Settings before dispatch.

## Read-only request scope
Only HTTP GET calls are made. The script reads bucket configuration, retention/lifecycle/replication policy endpoints, OCI Identity compartment/policy/group/user/dynamic-group data, and user-group memberships. It does not list objects or read object contents. It performs bucket-level GET access probes with both principals to distinguish expected read access from denied access. No write request is issued.

## Report contents and confidentiality
The encrypted report includes bucket properties, compartment hierarchy, IAM policies and principal/group membership evidence, and the four bucket/principal access probes. IAM statements and memberships support a human effective-permissions review; the script does not claim to implement OCI's complete policy evaluator. Successful GET probes do not prove that write access is denied.

The report is encrypted in memory using AES-256-GCM with a random data key, wrapped using the recipient RSA public key (OAEP-SHA256). Only the encrypted `.enc` file is uploaded as a GitHub Actions artifact. The plaintext report is not logged or uploaded.

## Run procedure
1. Confirm the GitHub environment has required reviewers and restricted deployment branches.
2. Configure the listed secrets; do not reuse the Primary user as Recovery.
3. Open Actions → Bridge OCI Primary and Recovery Read-only Evidence Inventory → Run workflow.
4. Enter both exact bucket names. Do not dispatch until environment protection and read-only IAM policy scope have been independently confirmed.
5. Download the encrypted artifact and decrypt it offline with the matching private key. Preserve the encrypted original and verify the plaintext SHA-256.

## Status interpretation
- `READABLE`: this principal could GET bucket configuration.
- `DENIED_403`: OCI explicitly denied the bucket GET.
- `NOT_FOUND_OR_NOT_AUTHORIZED_404`: OCI returned 404; existence and permission remain ambiguous.
- `NOT_FOUND_OR_UNSUPPORTED`: optional configuration endpoint returned 404; do not infer the feature is disabled.

This workflow does not certify Recovery isolation by itself. A human review must reconcile inherited and compartment policy statements, group memberships, dynamic-group rules, conditions, and resource-level behavior. It cannot prove write-deny behavior without a separately approved non-production negative test.
