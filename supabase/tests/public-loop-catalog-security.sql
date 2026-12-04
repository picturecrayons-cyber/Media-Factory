-- Read-only security regression for public.public_loop_catalog().
-- Run against the isolated Testing project after each catalog RPC change.
-- This test performs catalog introspection only; it does not mutate rows or schema.
DO $catalog_security_test$
DECLARE
  fn_oid oid;
  fn_def text;
  fn_result text;
  fn_config text[];
  fn_acl aclitem[];
  required_fragments text[] := ARRAY[
    'p.destination = ''CRAYONS_LOOP''',
    'p.authorization_status = ''AUTHORIZED''',
    'p.approved_at is not null',
    'p.revoked_at is null',
    'p.window_start is not null',
    'p.window_end is not null',
    'p.window_start <= now()',
    'p.window_end > now()',
    'p.territories @> array[''WORLDWIDE'']',
    'p.languages @> array[l.language]',
    'p.exploitation_models @> array[l.access_tier]',
    'l.is_listed is true',
    'l.is_published is true',
    'l.bridge_title_id is not null',
    'rg.status = ''VALID''',
    'lc.status = ''APPROVED''',
    'q.status = ''PASSED''',
    'g.ott_preparation_status = ''READY''',
    'g.packaging_status = ''COMPLETE''',
    'g.curation_status = ''APPROVED''',
    'g.delivery_status = ''READY'''
  ];
  fragment text;
  sensitive_table text;
BEGIN
  SELECT p.oid, pg_get_functiondef(p.oid), pg_get_function_result(p.oid),
         p.proconfig, p.proacl
    INTO fn_oid, fn_def, fn_result, fn_config, fn_acl
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'public_loop_catalog'
    AND p.pronargs = 0;

  IF fn_oid IS NULL THEN
    RAISE EXCEPTION 'FAIL: public.public_loop_catalog() is missing';
  END IF;

  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = fn_oid) THEN
    RAISE EXCEPTION 'FAIL: catalog RPC is not SECURITY DEFINER';
  END IF;

  IF NOT ('search_path=""' = ANY(coalesce(fn_config, ARRAY[]::text[]))) THEN
    RAISE EXCEPTION 'FAIL: catalog RPC search_path is not pinned empty: %', fn_config;
  END IF;

  IF NOT has_function_privilege('anon', fn_oid, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', fn_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: intended public catalog roles cannot execute the RPC';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM aclexplode(coalesce(fn_acl, acldefault('f', (SELECT proowner FROM pg_proc WHERE oid = fn_oid)))) a
    WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'FAIL: RPC grants EXECUTE to PUBLIC instead of explicit API roles';
  END IF;

  IF fn_result ~* '(rights|legal|qc|evidence|master_key|poster_key|playback_url|storage_key)' THEN
    RAISE EXCEPTION 'FAIL: sensitive field appears in RPC return contract: %', fn_result;
  END IF;

  FOREACH fragment IN ARRAY required_fragments LOOP
    IF position(lower(fragment) IN lower(fn_def)) = 0 THEN
      RAISE EXCEPTION 'FAIL: catalog RPC is missing authorization predicate: %', fragment;
    END IF;
  END LOOP;

  FOREACH sensitive_table IN ARRAY ARRAY[
    'bridge_rights_grants', 'bridge_legal_cases', 'bridge_qc_cases'
  ] LOOP
    IF has_table_privilege('anon', format('public.%I', sensitive_table), 'SELECT')
       OR has_table_privilege('authenticated', format('public.%I', sensitive_table), 'SELECT') THEN
      RAISE EXCEPTION 'FAIL: client role has direct SELECT on sensitive table %', sensitive_table;
    END IF;
  END LOOP;

  RAISE NOTICE 'PASS: public catalog RPC has explicit execute roles, pinned search_path, approved publication/rights/legal/QC/delivery predicates, no sensitive output fields, and no direct client access to evidence tables';
END
$catalog_security_test$;
