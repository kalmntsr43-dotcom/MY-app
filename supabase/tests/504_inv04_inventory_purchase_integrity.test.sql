begin;
select plan(18);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values('00000000-0000-4000-8000-000000000504','authenticated','authenticated','inv04-504@example.test','',now(),'{}','{}',now(),now());
insert into public.stores(id,owner_user_id,name,activity)
values('10000000-0000-4000-8000-000000000504','00000000-0000-4000-8000-000000000504','INV04 disposable store','mixed');
insert into public.products(id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price)
values('20000000-0000-4000-8000-000000000504','10000000-0000-4000-8000-000000000504','Purchase item','piece',0,0,0,100),
('20000000-0000-4000-8000-000000000505','10000000-0000-4000-8000-000000000504','Large variant parent','piece',9007199254740991,0,0,100);
insert into public.product_variants(id,store_id,product_id,size,quantity,stock_value,unit_cost,retail_price,wholesale_price,reorder_level,archived)
values('21000000-0000-4000-8000-000000000504','10000000-0000-4000-8000-000000000504','20000000-0000-4000-8000-000000000505','A',1,0,0,100,100,0,false),
('21000000-0000-4000-8000-000000000505','10000000-0000-4000-8000-000000000504','20000000-0000-4000-8000-000000000505','B',9007199254740990,0,0,100,100,0,false);
insert into public.suppliers(id,store_id,name,balance)
values('40000000-0000-4000-8000-000000000504','10000000-0000-4000-8000-000000000504','Supplier',0);
create function pg_temp.shop() returns uuid language sql as $$select '10000000-0000-4000-8000-000000000504'::uuid$$;
create function pg_temp.catalog(suffix text,qty bigint,legacy text,unit_code text,carton_code text,day date) returns jsonb language sql as $$
select public.apply_catalog_sync_event(pg_temp.shop(),'product.created',
 ('22000000-0000-4000-8000-000000000'||suffix)::uuid,'inv04-catalog-'||suffix,
 jsonb_build_object('id','22000000-0000-4000-8000-000000000'||suffix,'storeId',pg_temp.shop(),'name','Catalog '||suffix,
 'barcode',legacy,'unitBarcode',unit_code,'cartonBarcode',carton_code,'unit','piece','unitsPerCarton',12,'quantity',qty,
 'stockValue',qty*100,'lastKnownCost',100,'retailPrice',150,'wholesalePrice',130,'reorderLevel',0),
 case when qty>0 then jsonb_build_object('id','23000000-0000-4000-8000-000000000'||suffix,'storeId',pg_temp.shop(),
 'productId','22000000-0000-4000-8000-000000000'||suffix,'type','opening','quantityChange',qty,'costImpact',qty*100,'dateKey',day)
 else null end)
$$;
create function pg_temp.credit_purchase(suffix text) returns uuid language sql as $$
select public.post_purchase(pg_temp.shop(),date '2026-12-10',100,0,100,'inv04-purchase-'||suffix,
 jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000'||suffix,'product_id','20000000-0000-4000-8000-000000000504',
 'quantity',1,'entered_quantity',1,'entered_unit','piece','unit_cost',100,'line_total',100)),
 '40000000-0000-4000-8000-000000000504')
$$;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000504',true);
select set_config('request.jwt.claim.role','authenticated',true);
select lives_ok($q$select pg_temp.catalog('504',3,'U504','U504','C504',date '2026-12-08')$q$,'valid opening stock and unit aliases accepted');
select lives_ok($q$select public.apply_day_close_sync_event(pg_temp.shop(),'50000000-0000-4000-8000-000000000504',date '2026-12-09',0,0,0,null,'inv04-close')$q$,'close ledger prefix');
select throws_ok($q$select pg_temp.catalog('505',2,'U505','U505','C505',date '2026-12-08')$q$,'P0001','inventory_day_closed','new opening stock cannot alter closed prefix');
select lives_ok($q$select pg_temp.catalog('504',3,'U504','U504','C504',date '2026-12-08')$q$,'exact catalog replay remains valid after close');
select lives_ok($q$select pg_temp.catalog('506',0,'U506','U506','C506',date '2026-12-08')$q$,'zero-stock catalog creation remains possible');
select throws_ok($q$select pg_temp.catalog('507',0,'C507','U507','C507',date '2026-12-10')$q$,'23514','catalog_carton_barcode_conflicts_with_unit','carton cannot alias legacy piece barcode');
select throws_ok($q$select public.post_stock_count_variant(pg_temp.shop(),'20000000-0000-4000-8000-000000000505','21000000-0000-4000-8000-000000000504',date '2026-12-10',2,'inv04-count-overflow',null)$q$,'P0001','inventory_stock_out_of_safe_range','parent stock overflow rejected atomically');
select lives_ok($q$select pg_temp.credit_purchase('504')$q$,'reconciled supplier credit purchase accepted');
reset role;
-- Intentional corrupt fixture, only in the rolled-back pgTAP database.
update public.suppliers set balance=50 where id='40000000-0000-4000-8000-000000000504';
set local role authenticated;
select throws_ok($q$select pg_temp.credit_purchase('505')$q$,'P0001','supplier_balance_does_not_match_debt_ledger','mismatched supplier payable rejects purchase');
select lives_ok($q$select pg_temp.credit_purchase('504')$q$,'completed receipt replay does not post a new payable');
reset role;
select throws_ok($q$update public.product_variants set quantity=1.5 where id='21000000-0000-4000-8000-000000000504'$q$,'P0001','inventory_stock_out_of_safe_range','new fractional option stock cannot be written');
select throws_ok($q$update public.products set stock_value=9007199254740992 where id='20000000-0000-4000-8000-000000000505'$q$,'P0001','inventory_stock_out_of_safe_range','new unsafe parent value cannot be written');
select is((select count(*) from public.products where id in ('22000000-0000-4000-8000-000000000505','22000000-0000-4000-8000-000000000507')),0::bigint,'rejected products not persisted');
select is((select count(*) from public.stock_movements where store_id=pg_temp.shop() and movement_type='opening'),1::bigint,'opening movement exactly once');
select is((select quantity from public.products where id='20000000-0000-4000-8000-000000000505'),9007199254740991::numeric,'parent quantity unchanged');
select is((select quantity from public.product_variants where id='21000000-0000-4000-8000-000000000504'),1::numeric,'variant quantity unchanged');
select is((select count(*) from public.purchases where store_id=pg_temp.shop()),1::bigint,'failed and replayed purchases add no invoices');
select is((select sum(remaining_amount)::bigint from public.debts where store_id=pg_temp.shop() and party_type='supplier'),100::bigint,'supplier debt unchanged');
select * from finish();
rollback;
