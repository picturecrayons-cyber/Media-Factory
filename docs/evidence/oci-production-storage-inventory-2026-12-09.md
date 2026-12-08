# OCI Production Storage — Evidence Record

**Recorded:** 2026-12-09  
**Repository:** `picturecrayons-cyber/Media-Factory`  
**Scope:** Read-only evidence capture. No OCI resources, IAM policies, application configuration, database records, deployments, or release gates were changed.

## Screenshot-confirmed observations

The user-provided OCI Console screenshots show the tenancy `picturecrayons`, with the Console region displayed as **India West (Mumbai)**. The Object Storage bucket list under compartment `picturecrayons (root)` showed:

| Bucket | Default tier | Visibility | Created |
|---|---|---|---|
| `bucket-20260526-1544` | Standard | Private | May 26, 2026, 10:14 UTC |
| `crayons-bridge-recovery` | Standard | Private | Nov 15, 2026, 08:21 UTC |
| `fsdr-auto-6ce8febc-objectstorage-bom` | Standard | Private | Jun 6, 2026, 19:56 UTC |

These observations establish only that the three named buckets appeared in the supplied listing and were displayed as Private. The earlier Console home screenshot displayed India West (Mumbai), but the bucket details view has not yet independently established each bucket's region.

## Not yet verified

- Bucket-level region, namespace, lifecycle, versioning, retention, encryption and object contents.
- Whether `crayons-bridge-recovery` is suitable as the Production recovery target.
- Dedicated Production-only OCI identity and group membership.
- Effective IAM permissions and restriction to intended buckets/prefixes.
- A separate Production Primary bucket and its suitability.
- Actual object upload, HEAD/metadata, GET and SHA-256 verification.
- Recovery-copy operation and checksum comparison.

## Important scope notes

- Do not treat the existing Preview bucket `bucket-20260526-1544` as Production-approved.
- Do not repurpose or delete any existing bucket based only on this inventory.
- Do not create a duplicate Recovery bucket until the existing `crayons-bridge-recovery` bucket has been inspected.
- No OCI credentials, private keys, passwords, or authentication codes are recorded here.
- OCI account-side verification could not be performed through the available connector in this session.

## Release status

**OCI Production provisioning: INCOMPLETE.**  
**Production release: HOLD — NOT CERTIFIED.**

This record is an evidence note, not an approval or certification.