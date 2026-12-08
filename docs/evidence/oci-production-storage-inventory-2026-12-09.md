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

## 6. IAM identity and policy review — user-provided Console evidence

The following observations were supplied from the OCI Console during this review. They are recorded as screenshot/text evidence, not as an independent OCI API inspection.

### Default identity domain

- Domain: `Default`; status: Active; home region: India West (Mumbai).
- User `abijithasokan@crayonspictures.com` is Active.
- The `Administrators` group contains `abijithasokan@crayonspictures.com`.
- The same user is assigned the `Identity Domain Administrator` role in the Default domain.
- The Default domain showed two groups: `All Domain Users` and `Administrators`.

### `Tenant Admin Policy` — Active

Compartment: `picturecrayons (root)`

Statement shown in OCI Console:

```text
ALLOW GROUP Administrators to manage all-resources IN TENANCY
```

Assessment:
- This grants the `Administrators` group tenancy-wide `manage all-resources` permissions.
- Since the reviewed user is shown as a member of that group, the user is included in this policy's principal scope.
- This is broad tenancy-level authority, not a least-privilege Production storage identity.
- Do not change or remove this policy as part of this evidence-only review; any redesign requires a separately reviewed access plan to avoid lockout or service disruption.

### `bridge-storage-copy-policy` — Active

Compartment: `picturecrayons (root)`

Statement shown in OCI Console:

```text
Allow service objectstorage-ap-mumbai-1 to manage object-family in tenancy where any {request.permission='OBJECT_READ', request.permission='OBJECT_INSPECT', request.permission='OBJECT_CREATE', request.permission='OBJECT_OVERWRITE', request.permission='OBJECT_DELETE'}
```

Assessment:
- Principal is the Mumbai Object Storage service principal: `service objectstorage-ap-mumbai-1`.
- The listed permissions are object read, inspect, create, overwrite and delete.
- Scope is `object-family` in the tenancy, constrained by the listed request permissions; no specific bucket or compartment restriction is visible in the statement.
- This is a service-principal policy, not proof that the StreamVista/Bridge/Loop application identity can access the buckets.
- The policy description refers to copyObject, but the displayed statement includes the broader listed object permissions. Treat its effective use and necessity as requiring independent security review.

### Verification boundary and next checks

- The two policy statements and Default-domain group membership are recorded from user-provided OCI Console text.
- No direct OCI API call, policy simulation, effective-permission evaluation, object upload/HEAD/GET, or checksum test was performed by this session.
- The reviewed material does not establish a dedicated restricted Production application identity, bucket-specific Primary/Recovery access, or successful Recovery copy.
- The separate `crayonscreatorstudiocloud` domain is Active, but its group membership and policy assignments have not yet been reviewed.

**IAM review status:** POLICY TEXT PARTIALLY VERIFIED FROM USER-PROVIDED CONSOLE EVIDENCE.  
**Least-privilege Production identity:** NOT VERIFIED.  
**Primary/Recovery object access and integrity tests:** NOT PERFORMED.


## 7. Creator Studio Cloud identity domain — user-provided Console evidence

The following details were supplied from the OCI Console during the identity audit. They are recorded as user-provided Console evidence, not as an independent OCI API inspection.

### Domain details

- Domain: `crayonscreatorstudiocloud`
- Status: Active
- Type: Free
- Home region: India West (Mumbai)
- Created: May 29, 2026, 07:42:30 UTC
- Remote disaster recovery region: India South (Hyderabad)
- Remote region disaster recovery status: Not Enabled

### Users and groups

- Users shown: 1
- Active user: `abijithasokan@crayonspictures.com`
- Groups shown: 2
  - `All Domain Users`
  - `Domain_Administrators`

### Verification boundary

- The domain, user listing, and group names/count are confirmed only from the user-provided Console text.
- Membership of `Domain_Administrators` has not yet been inspected.
- Assignment of the Identity Domain Administrator role in this domain has not yet been inspected.
- IAM policy assignments and effective OCI Object Storage permissions for this domain/user have not been verified.
- The domain's remote-region disaster recovery is not enabled; this is an identity-domain resilience observation and does not establish Object Storage recovery status.

**Creator Studio Cloud identity audit:** PARTIALLY VERIFIED FROM USER-PROVIDED CONSOLE EVIDENCE.  
**Dedicated restricted Production Storage identity:** NOT VERIFIED.  
**Primary/Recovery bucket access and object-integrity tests:** NOT PERFORMED.
