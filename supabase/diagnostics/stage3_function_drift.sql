-- Definitions for the nine differing function fingerprints; no table rows.
select p.proname, pg_get_function_identity_arguments(p.oid) as arguments,
  pg_get_functiondef(p.oid) as definition,
  has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
  has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname in (
  'add_store_owner_membership','apply_day_close_sync_event','archive_product_variant_sync_event',
  'begin_store_snapshot','guard_catalog_barcode_uniqueness','is_store_manager_or_owner',
  'post_cash_adjustment','post_expense','update_product_variant_sync_event'
) order by p.proname;

-- Stage 4 private financial cores: compare actual bodies and direct grants too.
select p.proname,pg_get_function_identity_arguments(p.oid) as arguments,pg_get_functiondef(p.oid) as definition,
  has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
  has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='phase10_private' and p.proname in ('stage4_post_payment','stage4_post_expense') order by p.proname;
