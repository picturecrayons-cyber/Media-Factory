# DIT OCI Primary / Recovery Preview configuration

This configuration is **Preview-only** for the Testing database. Never copy these
variables into Production as part of this change. Secret values must be entered
directly in Vercel as Sensitive/Encrypted variables; never commit them.

## Required Preview variables

| Variable | Purpose |
| --- | --- |
| `OCI_TENANCY_OCID` | Primary tenancy OCID |
| `OCI_USER_OCID` | Primary signer user OCID |
| `OCI_FINGERPRINT` | Primary API signing-key fingerprint (may be derived if omitted) |
| `OCI_PRIVATE_KEY` | Primary PEM private key |
| `OCI_REGION` | Primary Object Storage region |
| `OCI_NAMESPACE` | Primary namespace (optional; resolved with Primary signer when omitted) |
| `OCI_BUCKET_NAME` | Primary bucket |
| `OCI_PRIMARY_PREFIX` | Primary allowed object prefix; default `bridge-dit-primary/` |
| `OCI_RECOVERY_TENANCY_OCID` | Recovery tenancy OCID |
| `OCI_RECOVERY_USER_OCID` | Recovery signer user OCID; must differ from Primary user |
| `OCI_RECOVERY_FINGERPRINT` | Recovery signing-key fingerprint (may be derived if omitted) |
| `OCI_RECOVERY_PRIVATE_KEY` | Recovery PEM private key |
| `OCI_RECOVERY_REGION` | Recovery Object Storage region |
| `OCI_RECOVERY_NAMESPACE` | Recovery namespace (optional; resolved with Recovery signer when omitted) |
| `OCI_RECOVERY_BUCKET_NAME` | Separate Recovery bucket |
| `OCI_RECOVERY_PREFIX` | Recovery allowed object prefix; default `bridge-dit-recovery/` |
| `OCI_PRIMARY_POLICY_VERIFIED` | Set to literal `true` only after the Primary IAM policy is independently reviewed |
| `OCI_PRIMARY_POLICY_SCOPE` | Exact `bucket/prefix` scope reviewed for Primary |
| `OCI_RECOVERY_POLICY_VERIFIED` | Set to literal `true` only after the Recovery IAM policy is independently reviewed |
| `OCI_RECOVERY_POLICY_SCOPE` | Exact `bucket/prefix` scope reviewed for Recovery |

The Primary and Recovery users, buckets and prefixes must be distinct. The
Recovery principal must have only the required source-read permission on the
Primary prefix and destination-write/read-back permissions on its Recovery
prefix. The Primary principal must not have write permission to the Recovery
prefix. Review the actual OCI IAM policies and bucket configuration before
setting either policy attestation to `true`.

The policy attestation variables are explicit operator attestations, not an
automated OCI IAM policy inspection API. Until both are configured with exact
bucket/prefix scopes, DIT upload and verification remain blocked.

## Final sign-off allowlist

`BRIDGE_DIT_OPERATIONS_USER_IDS` is configured as a **Sensitive, Preview-only**
Vercel environment variable scoped to
`feat/creator-portal-pages-mainline`. It contains the approved internal
Super Admin user ID. Do not pass this allowlist from a browser/client request.

## Release gates

- Testing/Preview only; Production DB and OCI remain HOLD / READ-ONLY.
- A Preview build being READY does not certify OCI access or actual file transfer.
- Run authenticated Studio-denial and allowlisted Super Admin sign-off tests
  only after valid test accounts, Recovery credentials and both independently
  reviewed IAM policies are configured.
- Record object key, bucket, namespace, region, byte count, SHA-256 and read-back
  timestamp for each file in both vaults.
- Do not sign off unless every canonical manifest file reconciles in both vaults.
