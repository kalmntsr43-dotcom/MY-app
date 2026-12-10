-- Phase 10: close direct store INSERT and anonymous SECURITY DEFINER execution.
-- Applies only to the isolated CI database during this workflow; never run against
-- the linked/live Supabase project without a separate approval and migration review.

BEGIN;

-- Fail closed unless the only effective table INSERT grant is the known direct
-- grant to authenticated. PUBLIC and inherited-role grants require separate review.
DO $stores_insert_preflight$
DECLARE
  v_alternate_table_grant boolean;
  v_alternate_column_grant boolean;
  v_direct_authenticated_grant boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS c
    CROSS JOIN LATERAL pg_catalog.aclexplode(
      COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))
    ) AS acl
    WHERE c.oid = 'public.stores'::regclass
      AND acl.privilege_type = 'INSERT'
      AND acl.grantee <> 'authenticated'::regrole
      AND CASE
        WHEN acl.grantee = 0 THEN true
        ELSE pg_catalog.pg_has_role('authenticated', acl.grantee, 'USAGE')
      END
  ) INTO v_alternate_table_grant;

  SELECT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS c
    JOIN pg_catalog.pg_attribute AS a
      ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    CROSS JOIN LATERAL pg_catalog.aclexplode(a.attacl) AS acl
    WHERE c.oid = 'public.stores'::regclass
      AND acl.privilege_type = 'INSERT'
      AND CASE
        WHEN acl.grantee = 0 THEN true
        WHEN acl.grantee = 'authenticated'::regrole THEN true
        ELSE pg_catalog.pg_has_role('authenticated', acl.grantee, 'USAGE')
      END
  ) INTO v_alternate_column_grant;

  SELECT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS c
    CROSS JOIN LATERAL pg_catalog.aclexplode(
      COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))
    ) AS acl
    WHERE c.oid = 'public.stores'::regclass
      AND acl.grantee = 'authenticated'::regrole
      AND acl.privilege_type = 'INSERT'
  ) INTO v_direct_authenticated_grant;

  IF v_alternate_table_grant OR v_alternate_column_grant THEN
    RAISE EXCEPTION
      'stores_insert_alternate_grant_found: inspect PUBLIC, inherited roles, and column ACLs';
  END IF;

  IF NOT v_direct_authenticated_grant THEN
    RAISE EXCEPTION
      'expected_direct_authenticated_insert_grant_not_found: refresh privilege baseline';
  END IF;
END;
$stores_insert_preflight$;

REVOKE INSERT ON TABLE public.stores FROM authenticated;

DO $stores_insert_postflight$
DECLARE
  v_column_name text;
BEGIN
  IF pg_catalog.has_table_privilege('authenticated', 'public.stores', 'INSERT') THEN
    RAISE EXCEPTION 'authenticated_still_has_effective_stores_insert';
  END IF;

  FOR v_column_name IN
    SELECT a.attname
    FROM pg_catalog.pg_attribute AS a
    WHERE a.attrelid = 'public.stores'::regclass
      AND a.attnum > 0 AND NOT a.attisdropped
  LOOP
    IF pg_catalog.has_column_privilege(
      'authenticated', 'public.stores', v_column_name, 'INSERT'
    ) THEN
      RAISE EXCEPTION 'authenticated_still_has_effective_stores_column_insert: %', v_column_name;
    END IF;
  END LOOP;
END;
$stores_insert_postflight$;

-- The seven functions below are invoked by authenticated sync flows, and each
-- checks auth.uid() plus store membership/role inside its SECURITY DEFINER body.
-- Preserve authenticated EXECUTE; remove only the explicit anon grants reported
-- by the read-only CI privilege diagnostic. Their fixed search_path is retained.

REVOKE ALL ON FUNCTION public.apply_inventory_damage_variant_sync_event(
  uuid, uuid, uuid, uuid, uuid, date, bigint, bigint, text, text
) FROM anon;

REVOKE ALL ON FUNCTION public.apply_product_variant_sync_event(
  uuid, uuid, uuid, text, text, text, text, text, text, jsonb, bigint, bigint, numeric
) FROM anon;

REVOKE ALL ON FUNCTION public.apply_stock_count_variant_sync_event(
  uuid, uuid, uuid, uuid, uuid, date, bigint, bigint, bigint, bigint, text, text
) FROM anon;

REVOKE ALL ON FUNCTION public.archive_product_variant_sync_event(
  uuid, uuid, text
) FROM anon;

REVOKE ALL ON FUNCTION public.post_inventory_damage_variant(
  uuid, uuid, uuid, date, bigint, text, text
) FROM anon;

REVOKE ALL ON FUNCTION public.post_stock_count_variant(
  uuid, uuid, uuid, date, bigint, text, text
) FROM anon;

REVOKE ALL ON FUNCTION public.update_product_variant_sync_event(
  uuid, uuid, text, text, text, text, text, text, jsonb, bigint, bigint, numeric
) FROM anon;

-- Fail closed if any of the diagnosed SECURITY DEFINER functions remains
-- executable by anon or loses the authenticated grant required by the app.
DO $function_privilege_postflight$
DECLARE
  v_function regprocedure;
BEGIN
  FOREACH v_function IN ARRAY ARRAY[
    'public.apply_inventory_damage_variant_sync_event(uuid,uuid,uuid,uuid,uuid,date,bigint,bigint,text,text)'::regprocedure,
    'public.apply_product_variant_sync_event(uuid,uuid,uuid,text,text,text,text,text,text,jsonb,bigint,bigint,numeric)'::regprocedure,
    'public.apply_stock_count_variant_sync_event(uuid,uuid,uuid,uuid,uuid,date,bigint,bigint,bigint,bigint,text,text)'::regprocedure,
    'public.archive_product_variant_sync_event(uuid,uuid,text)'::regprocedure,
    'public.post_inventory_damage_variant(uuid,uuid,uuid,date,bigint,text,text)'::regprocedure,
    'public.post_stock_count_variant(uuid,uuid,uuid,date,bigint,text,text)'::regprocedure,
    'public.update_product_variant_sync_event(uuid,uuid,text,text,text,text,text,text,jsonb,bigint,bigint,numeric)'::regprocedure
  ]
  LOOP
    IF pg_catalog.has_function_privilege('anon', v_function, 'EXECUTE') THEN
      RAISE EXCEPTION 'anon_still_has_execute_on_security_definer: %', v_function;
    END IF;
    IF NOT pg_catalog.has_function_privilege('authenticated', v_function, 'EXECUTE') THEN
      RAISE EXCEPTION 'authenticated_execute_was_lost: %', v_function;
    END IF;
  END LOOP;
END;
$function_privilege_postflight$;

COMMIT;

NOTIFY pgrst, 'reload schema';
