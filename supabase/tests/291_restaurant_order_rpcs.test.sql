begin;
select plan(13);

select has_function('public','save_restaurant_menu_item','menu save RPC exists');
select has_function('public','create_restaurant_order','order create RPC exists');
select has_function('public','set_restaurant_order_status','order status RPC exists');

select ok(has_function_privilege('authenticated','public.save_restaurant_menu_item(uuid,uuid,text,text,jsonb,jsonb,boolean)','EXECUTE'),'authenticated may call menu RPC');
select ok(has_function_privilege('authenticated','public.create_restaurant_order(uuid,text,text,text,text,jsonb)','EXECUTE'),'authenticated may call order RPC');
select ok(has_function_privilege('authenticated','public.set_restaurant_order_status(uuid,uuid,text)','EXECUTE'),'authenticated may call status RPC');

select ok(not has_function_privilege('anon','public.save_restaurant_menu_item(uuid,uuid,text,text,jsonb,jsonb,boolean)','EXECUTE'),'anon cannot call menu RPC');
select ok(not has_function_privilege('anon','public.create_restaurant_order(uuid,text,text,text,text,jsonb)','EXECUTE'),'anon cannot call order RPC');
select ok(not has_function_privilege('anon','public.set_restaurant_order_status(uuid,uuid,text)','EXECUTE'),'anon cannot call status RPC');

select ok(
  exists (
    select 1 from pg_indexes
    where schemaname='public' and tablename='restaurant_orders'
      and indexname='restaurant_orders_store_idempotency_uidx'
      and indexdef ilike '%unique%'
      and indexdef ilike '%(store_id, idempotency_key)%'
  ),
  'restaurant orders have a unique per-store idempotency index'
);
select ok((select relrowsecurity from pg_class where oid='public.restaurant_orders'::regclass),'restaurant orders retain RLS');
select ok(not has_table_privilege('authenticated','public.restaurant_orders','INSERT'),'authenticated cannot bypass order RPC');
select ok(not has_table_privilege('authenticated','public.restaurant_orders','UPDATE'),'authenticated cannot bypass status RPC');

select * from finish();
rollback;
