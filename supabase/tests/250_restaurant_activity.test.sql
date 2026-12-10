begin;

select plan(3);

select ok(
  pg_catalog.pg_get_constraintdef(c.oid) like '%restaurant%',
  'stores activity constraint accepts restaurant'
)
from pg_catalog.pg_constraint c
where c.conrelid = 'public.stores'::regclass
  and c.conname = 'stores_activity_check';

select ok(
  pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'public.create_store_for_current_user(text,text,boolean)'::regprocedure
    ), 'restaurant'
  ) > 0,
  'guarded store creation RPC accepts restaurant'
);

select ok(
  pg_catalog.position(
    'restaurant' in pg_catalog.pg_get_functiondef(
      'private.link_pending_store_for_current_user_impl(uuid,uuid,text,text,boolean,integer)'::regprocedure
    ), 'restaurant'
  ) > 0,
  'cloud-link RPC accepts restaurant'
);

select * from finish();
rollback;
