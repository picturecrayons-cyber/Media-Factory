-- READ-ONLY snapshot query. Run in the Production Supabase SQL Editor.
-- It emits only the 84 candidate asset rows previously identified for the 10
-- explicitly allow-listed internal-test titles. It does not update any row.
-- Copy manifest_json into the protected GitHub Environment secret
-- BRIDGE_PRODUCTION_ASSET_MANIFEST_JSON. Compare manifest_sha256 to the
-- digest pinned in scripts/oci-production-per-asset-head.mjs.
-- Never commit or paste the manifest JSON into an issue or workflow input.

with manifest as (
  select jsonb_agg(
    jsonb_build_object(
      'assetId', a.id,
      'titleId', a.title_id,
      'legacyKey', a.s3_key,
      'declaredByteSize', a.byte_size
    )
    order by a.title_id, a.id
  ) as body
  from public.bridge_assets as a
  where a.title_id = any (
    array[
      'bridge-oci-e2e-7be3ab166df28709',
      '6780261a11a08d91eff591d3e45a9e7b',
      '518bf0368deafaae8c480e637a0753ff',
      'd8c1d183d047835e96ebdc5b3df35613',
      'ef7beeb5944445286c73294a0f3edfed',
      'a673f4f59841d7fdb1f2c9b373a7ba91',
      '4b6fa1e61c4268dcea5ea0865295088b',
      '43d183d2da9e0c673df9c85d2db11d46',
      'e9e400c8263f30d01fadb975aa8df38b',
      '7f6265b66013abe582dc5e16aabe7b15'
    ]::text[]
  )
)
select
  body::text as manifest_json,
  encode(extensions.digest(convert_to(body::text, 'UTF8'), 'sha256'), 'hex') as manifest_sha256,
  jsonb_array_length(body) as manifest_rows,
  octet_length(convert_to(body::text, 'UTF8')) as manifest_bytes
from manifest;
