begin;
select plan(18);

select has_table('public','restaurant_menu_items','restaurant menu items table exists');
select has_table('public','restaurant_portions','restaurant portions table exists');
select has_table('public','restaurant_addons','restaurant add-ons table exists');
select has_table('public','restaurant_orders','restaurant orders table exists');
select has_table('public','restaurant_order_lines','restaurant order lines table exists');
select has_table('public','restaurant_order_line_addons','restaurant order line add-ons table exists');

select ok((select relrowsecurity from pg_class where oid='public.restaurant_menu_items'::regclass),'menu items RLS enabled');
select ok((select relrowsecurity from pg_class where oid='public.restaurant_portions'::regclass),'portions RLS enabled');
select ok((select relrowsecurity from pg_class where oid='public.restaurant_addons'::regclass),'addons RLS enabled');
select ok((select relrowsecurity from pg_class where oid='public.restaurant_orders'::regclass),'orders RLS enabled');
select ok((select relrowsecurity from pg_class where oid='public.restaurant_order_lines'::regclass),'order lines RLS enabled');
select ok((select relrowsecurity from pg_class where oid='public.restaurant_order_line_addons'::regclass),'line add-ons RLS enabled');

select ok(has_table_privilege('authenticated','public.restaurant_menu_items','select'),'authenticated can read menu through RLS');
select ok(not has_table_privilege('authenticated','public.restaurant_menu_items','insert'),'authenticated cannot write menu directly');
select ok(not has_table_privilege('authenticated','public.restaurant_orders','insert'),'authenticated cannot create orders directly');
select ok(not has_table_privilege('authenticated','public.restaurant_order_lines','insert'),'authenticated cannot insert order lines directly');
select ok(not has_table_privilege('anon','public.restaurant_orders','select'),'anonymous cannot read restaurant orders');
select ok(not has_table_privilege('anon','public.restaurant_orders','insert'),'anonymous cannot create restaurant orders');

select * from finish();
rollback;
