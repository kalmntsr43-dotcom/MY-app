begin;
select no_plan();
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values('00000000-0000-4000-8000-000000000502','authenticated','authenticated','db01-ref-502@example.test','',now(),'{}','{}',now(),now());
insert into public.stores(id,owner_user_id,name,activity) values
('10000000-0000-4000-8000-000000000502','00000000-0000-4000-8000-000000000502','Reference identity test','mixed');
insert into public.products(id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price)
values('20000000-0000-4000-8000-000000000502','10000000-0000-4000-8000-000000000502','Item','piece',0,0,0,150);
insert into public.suppliers(id,store_id,name,balance) values
('30000000-0000-4000-8000-000000000502','10000000-0000-4000-8000-000000000502','Supplier A',0),
('30000000-0000-4000-8000-000000000503','10000000-0000-4000-8000-000000000502','Supplier B',0);
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000502',true);
select set_config('request.jwt.claim.role','authenticated',true);
create function pg_temp.shop() returns uuid language sql as $$select '10000000-0000-4000-8000-000000000502'::uuid$$;
create function pg_temp.imported(p_suffix text,p_supplier uuid,p_reference text) returns jsonb language sql as $$
select public.apply_purchase_reference_sync_event(
 pg_temp.shop(),('40000000-0000-4000-8000-000000000'||p_suffix)::uuid,('50000000-0000-4000-8000-000000000'||p_suffix)::uuid,
 date '2026-12-08',100,0,100,'db01-ref-'||p_suffix,
 jsonb_build_array(jsonb_build_object('line_id',('60000000-0000-4000-8000-000000000'||p_suffix)::uuid,'product_id','20000000-0000-4000-8000-000000000502',
 'quantity',1,'entered_quantity',1,'entered_unit','piece','unit_cost',100,'line_total',100)),p_supplier,p_reference)
$$;
select set_config('db01.receipt',pg_temp.imported('502','30000000-0000-4000-8000-000000000502','ＩＮＶ-٠٠١')::text,true);
select is((select supplier_invoice_reference from public.purchases where store_id=pg_temp.shop()),'ＩＮＶ-٠٠١','original reference persists');
select is((select supplier_invoice_reference_normalized from public.purchases where store_id=pg_temp.shop()),'inv-001','canonical reference preserves leading zeros');
select is(pg_temp.imported('502','30000000-0000-4000-8000-000000000502','inv-001')->>'remoteId',current_setting('db01.receipt')::jsonb->>'remoteId','exact financial replay with equivalent reference returns receipt');
select throws_ok($q$select pg_temp.imported('502','30000000-0000-4000-8000-000000000502','inv-002')$q$,'P0001','supplier_invoice_reference_conflict','same receipt cannot change reference');
select throws_ok($q$select pg_temp.imported('503','30000000-0000-4000-8000-000000000502','INV-۰۰۱')$q$,'P0001','supplier_invoice_reference_conflict','separate device key cannot duplicate same supplier invoice');
select is((select count(*) from public.purchases where store_id=pg_temp.shop()),1::bigint,'duplicate rolls back invoice');
select is((select balance from public.suppliers where id='30000000-0000-4000-8000-000000000502'),100::bigint,'duplicate rolls back supplier balance');
select is((select quantity from public.products where id='20000000-0000-4000-8000-000000000502'),1::numeric,'duplicate rolls back stock');
select is((select count(*) from public.debts where store_id=pg_temp.shop()),1::bigint,'duplicate rolls back payable');
select is((select count(*) from public.sync_entity_mappings where store_id=pg_temp.shop() and source_event_key='db01-ref-503'),0::bigint,'duplicate rolls back mappings');
select lives_ok($q$select pg_temp.imported('504','30000000-0000-4000-8000-000000000503','INV-001')$q$,'different supplier may use same reference');
select is((select count(*) from public.purchases where store_id=pg_temp.shop()),2::bigint,'two independently scoped invoices');
select * from finish();
rollback;
