# OCI Production Storage — Evidence Record

**Recorded:** 2026-12-09  
**Repository:** `picturecrayons-cyber/Media-Factory`  
**Scope:** Read-only evidence capture. No OCI resources, IAM policies, application configuration, database records, deployments, or release gates were changed.

## 1. Bucket inventory — screenshot-confirmed

The user-provided OCI Console screenshots show the tenancy `picturecrayons`, with the Console region displayed as **India West (Mumbai)**. The Object Storage bucket list under compartment `picturecrayons (root)` showed:

| Bucket | Default tier | Visibility | Created |
|---|---|---|---|
| `bucket-20260526-1544` | Standard | Private | May 26, 2026, 10:14 UTC |
| `crayons-bridge-recovery` | Standard | Private | Nov 15, 2026, 08:21 UTC |
| `fsdr-auto-6ce8febc-objectstorage-bom` | Standard | Private | Jun 6, 2026, 19:56 UTC |

## 2. Recovery bucket details — screenshot-confirmed

Bucket: `crayons-bridge-recovery`

| Field | Observed value |
|---|---|
| Namespace | `bma8wibnommg` |
| Compartment | `picturecrayons (root)` |
| Created | Nov 15, 2026, 08:21 UTC |
| Bucket OCID | `ocid1.bucket.oc1.ap-mumbai-1.aaaaaaaa3tuc2jzctisk7kkjuo6l6h5zm56arebdxmcdhk4hl42dycan457a` |
| Storage tier | Standard |
| Visibility | Private |
| Encryption key | Oracle-managed key |
| Auto-tiering | Disabled |
| Emit object events | Disabled |
| Object versioning | Enabled |
| Approximate object count | 0 versioned objects |
| Approximate size | 0 bytes |
| Uncommitted multipart uploads | 0 (approximate) |

**Region finding:** The bucket OCID contains the region identifier `ap-mumbai-1`, confirming this bucket is in Mumbai. The Console home also displayed India West (Mumbai).

**Contents caveat:** OCI labels object count and size as approximate statistics that update periodically. The screen reports zero versioned objects and zero bytes; this is not a live object-by-object listing or proof of a successful empty-bucket audit.

**Permissions caveat:** This Bucket Details screen does not show IAM policies or effective permissions. Private visibility is confirmed, but the Production identity's access scope is not.

## 3. Assessment

- The existing `crayons-bridge-recovery` bucket is in Mumbai, private, Standard tier, and has versioning enabled.
- The displayed inventory indicates no stored objects at the time represented by the Console statistics.
- It may be a candidate Recovery bucket, but it is **not yet approved for Production use**. IAM scope, ownership/operational purpose, retention/recovery requirements and object-level tests remain unverified.
- The Primary bucket has not been identified or verified as Production-ready.
- Do not create a duplicate Recovery bucket until IAM and intended use of this existing bucket are checked.
- Do not repurpose or delete any existing bucket based only on these screenshots.
- Do not treat `bucket-20260526-1544` as Production-approved.

## 4. Remaining verification

1. Identify the dedicated Production-only OCI identity and its group membership.
2. Inspect IAM policies and verify least-privilege access to only the approved Production bucket(s)/prefix(es).
3. Identify and verify the Production Primary bucket.
4. Confirm whether the existing Recovery bucket is approved for the Production recovery role.
5. Perform an authorized test upload; verify object metadata/HEAD, GET and SHA-256.
6. Copy the test object to Recovery and compare the retrieved content/checksum.
7. Record the operator/reviewer, UTC timestamp, object key (non-sensitive), expected and actual checksum, and test result.

No OCI credentials, private keys, passwords, or authentication codes are recorded here. OCI account-side actions and object tests were not performed by this session.

## 5. Release status

**Recovery bucket metadata:** PARTIALLY VERIFIED FROM USER-PROVIDED CONSOLE SCREENSHOT.  
**OCI Production provisioning:** INCOMPLETE.  
**Production release:** HOLD — NOT CERTIFIED.

This record is an evidence note, not an approval or certification.