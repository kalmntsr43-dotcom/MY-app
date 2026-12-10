-- Phase 15: first-class restaurant activity support.
-- Preserve existing stores and RPC security while extending the activity allowlist.

begin;

alter table public.stores
  drop constraint if exists stores_activity_check;

alter table public.stores
  add constraint stores_activity_check
  check (activity in (
    'grocery', 'electronics', 'clothing', 'perfume',
    'household', 'wholesale', 'mixed', 'restaurant'
  ));

do $migration$
declare
  v_definition text;
  v_updated text;
begin
  v_definition := pg_catalog.pg_get_functiondef(
    'public.create_store_for_current_user(text,text,boolean)'::regprocedure
  );
  v_updated := pg_catalog.replace(
    v_definition,
    '''household'', ''wholesale'', ''mixed''',
    '''household'', ''wholesale'', ''mixed'', ''restaurant'''
  );
  if v_updated = v_definition then
    raise exception 'Could not extend create_store_for_current_user activity allowlist';
  end if;
  execute v_updated;

  v_definition := pg_catalog.pg_get_functiondef(
    'private.link_pending_store_for_current_user_impl(uuid,uuid,text,text,boolean,integer)'::regprocedure
  );
  v_updated := pg_catalog.replace(
    v_definition,
    '''household'', ''wholesale'', ''mixed''',
    '''household'', ''wholesale'', ''mixed'', ''restaurant'''
  );
  if v_updated = v_definition then
    raise exception 'Could not extend link_pending_store_for_current_user_impl activity allowlist';
  end if;
  execute v_updated;
end;
$migration$;

commit;

notify pgrst, 'reload schema';
