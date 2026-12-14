begin;
select no_plan();
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select ('00000000-0000-4000-8000-00000000050'||i)::uuid,'authenticated','authenticated','test-ph-'||i||'@example.test','',now(),'{}','{}',now(),now() from generate_series(0,2) i;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000500',true);
set local role authenticated;
select set_config('test.store',public.create_store_for_current_user('صيدلية اختبار','pharmacy',true)::text,true);
create function pg_temp.shop() returns uuid language sql as $$select current_setting('test.store')::uuid$$;
create function pg_temp.today() returns date language sql as $$select (now() at time zone 'Asia/Aden')::date$$;
create function pg_temp.run(b jsonb,k uuid default gen_random_uuid()) returns jsonb language sql as $$
  select public.pharmacy_commit(pg_temp.shop(),k,jsonb_build_object('today',pg_temp.today())||b)$$;
create function pg_temp.lot(n text) returns jsonb language sql as $$
  select x from jsonb_array_elements(public.pharmacy_snapshot(pg_temp.shop())->'lots') x where x->>'number'=n and x->>'original' is null$$;
select is(public.pharmacy_snapshot(pg_temp.shop())->>'today', pg_temp.today()::text,'trusted Aden date');
select throws_ok($$update public.stores set activity='mixed' where id=pg_temp.shop()$$,'P0001','pharmacy_activity_locked','store metadata cannot detach lot controls');
select throws_ok($$update public.stores set prevent_negative_stock=false where id=pg_temp.shop()$$,'P0001','pharmacy_negative_stock_denied','pharmacy cannot enable deficits');
select public.apply_cash_opening_sync_event(pg_temp.shop(),'ph-cash-start',gen_random_uuid(),10000,pg_temp.today());
select public.apply_catalog_sync_event(pg_temp.shop(),'product.created','20000000-0000-4000-8000-000000000500','ph-product-1',
  jsonb_build_object('id','20000000-0000-4000-8000-000000000500','storeId',pg_temp.shop(),'name','اختبار','category','دواء','quantity',0,
   'unit','piece','unitsPerCarton',30,'stockValue',0,'lastKnownCost',0,'retailPrice',20,'wholesalePrice',20,'reorderLevel',1,'archived',false,
   'attributes','{"pharmacy":"1","rule":"مسموح دون وصفة","source":"اختبار فقط","split":"نعم","base":"حبة","factor":"10","middle":"شريط","count":"3","pack":"علبة"}'::jsonb));
reset role;
insert into public.suppliers(id,store_id,name,balance) values ('30000000-0000-4000-8000-000000000500',pg_temp.shop(),'اختبار',0);
insert into public.customers(id,store_id,name,balance) values ('40000000-0000-4000-8000-000000000500',pg_temp.shop(),'اختبار',0);
insert into public.store_memberships(store_id,user_id,role,status) values(pg_temp.shop(),'00000000-0000-4000-8000-000000000502','cashier','active');
set local role authenticated;
create function pg_temp.receive(n text,d int) returns jsonb language sql as $$
 select pg_temp.run(jsonb_build_object('kind','purchase','invoice',n,'payment','cash','party','30000000-0000-4000-8000-000000000500',
 'lines',jsonb_build_array(jsonb_build_object('number',n,'productId','20000000-0000-4000-8000-000000000500','expires',pg_temp.today()+d,
 'quantity',1,'factor',30,'price',10))))$$;
create function pg_temp.sell(n text,q int,p text default 'cash') returns jsonb language sql as $$
 select jsonb_build_object('kind','sale','payment',p,'party',case when p='credit' then '40000000-0000-4000-8000-000000000500' end,
 'lines',jsonb_build_array(jsonb_build_object('productId','20000000-0000-4000-8000-000000000500','quantity',q,'factor',10,'price',20,
 'picks',jsonb_build_array(jsonb_build_object('lot',pg_temp.lot(n)->>'id','quantity',q*10)))))$$;
reset role;
update public.products set attributes=attributes||'{"rule":"يتطلب وصفة","split":"لا"}'::jsonb where store_id=pg_temp.shop();
set local role authenticated;
select throws_ok($$select pg_temp.run(pg_temp.sell('A',1))$$,'P0001','pharmacy_invalid_pack','strip blocked for sealed packs');
select throws_ok($$select pg_temp.run(jsonb_set(pg_temp.sell('A',1),'{lines,0,factor}','30'))$$,'P0001','pharmacy_dispensing_blocked','prescription gate');
reset role;
update public.products set attributes=attributes||'{"rule":"غير متحقق","split":"نعم"}'::jsonb where store_id=pg_temp.shop();
set local role authenticated;
select throws_ok($$select pg_temp.run(pg_temp.sell('A',1))$$,'P0001','pharmacy_dispensing_blocked','unknown rules stop dispensing');
reset role;
update public.products set attributes=attributes||'{"rule":"مسموح دون وصفة"}'::jsonb where store_id=pg_temp.shop();
set local role authenticated;
savepoint serial_checks;
reset role;
update public.products set barcode='fixture-only' where store_id=pg_temp.shop();
set local role authenticated;
create function pg_temp.serial_receipt(invoice text, serial text) returns jsonb language sql as $$
 select jsonb_build_object('kind','purchase','invoice',invoice,'payment','cash','party','30000000-0000-4000-8000-000000000500',
 'lines',jsonb_build_array(jsonb_build_object('number','S','productId','20000000-0000-4000-8000-000000000500','expires',pg_temp.today()+5,
 'quantity',1,'factor',30,'price',10,'scan',jsonb_build_object('barcode','fixture-only','number','S','serial',serial))))$$;
select throws_ok($$select pg_temp.run(jsonb_set(pg_temp.serial_receipt('test','X'),'{lines,0,scan,number}','"wrong"'))$$,
 'P0001','pharmacy_scan_mismatch','receipt must agree with encoded batch');
select pg_temp.run(pg_temp.serial_receipt('first','X'));
select is(pg_temp.lot('S')->>'serial','X','serialized receipt stored');
select throws_ok($$select pg_temp.run(pg_temp.serial_receipt('second','X'))$$,'P0001','pharmacy_serial_used','serial cannot arrive twice');
create function pg_temp.serial_sale() returns jsonb language sql as $$
 select jsonb_set(jsonb_set(pg_temp.sell('S',3),'{lines,0,factor}','30'),'{lines,0,quantity}','1')$$;
select throws_ok($$select pg_temp.run(pg_temp.serial_sale())$$,'P0001','pharmacy_scan_mismatch','manual sale cannot bypass serial');
select throws_ok($$select pg_temp.run(jsonb_set(pg_temp.serial_sale(),'{lines,0,scan}','{"barcode":"fixture-only","serial":"Y"}'))$$,
 'P0001','pharmacy_scan_mismatch','incorrect serial refused');
select pg_temp.run(jsonb_set(pg_temp.serial_sale(),'{lines,0,scan}','{"barcode":"fixture-only","serial":"X"}'));
select is(pg_temp.lot('S')->>'quantity','0','matching pack sold exactly once');
select throws_ok($$select pg_temp.run(pg_temp.serial_receipt('third','X'))$$,'P0001','pharmacy_serial_used','sold serial cannot reenter stock');
select pg_temp.receive('untracked',1);
select throws_ok($q$select pg_temp.run(jsonb_set(jsonb_set(jsonb_set(pg_temp.sell('untracked',3),'{lines,0,factor}','30'),'{lines,0,quantity}','1'),'{lines,0,scan}','{"barcode":"fixture-only","serial":"UNRECEIVED"}'))$q$,
 'P0001','pharmacy_scan_mismatch','cannot attach an unreceived serial to untracked stock');
select is(pg_temp.lot('untracked')->>'quantity','30','unreceived serial rejection leaves stock unchanged');
rollback to serial_checks;
select pg_temp.receive('B',100);
select pg_temp.receive('A',10);
select is((pg_temp.lot('A')->>'quantity')::int,30,'one box received as thirty pieces');
select throws_ok($$select pg_temp.receive('A',10)$$,'23505',null,'supplier invoice cannot repeat');
select throws_ok($$select pg_temp.receive('Ａ',10)$$,'23505',null,'fullwidth supplier reference cannot repeat');
select throws_ok($$select pg_temp.receive('C',0)$$,'P0001','pharmacy_invalid_lot','reject expired delivery');
select throws_ok($$select pg_temp.run(pg_temp.sell('B',1))$$,'P0001','pharmacy_refresh_required','FEFO blocks later lot');
select throws_ok($$select pg_temp.run(pg_temp.sell('A',1)||'{"today":"2000-01-01"}')$$,'P0001','pharmacy_refresh_required','stale device blocked');
select throws_ok($$select public.post_sale(pg_temp.shop(),pg_temp.today(),20,0,20,20,0,'bypass-test',
 jsonb_build_array(jsonb_build_object('line_id',gen_random_uuid(),'product_id','20000000-0000-4000-8000-000000000500',
 'quantity',1,'entered_quantity',1,'entered_unit','piece','unit_price',20,'line_total',20)))$$,'P0001','pharmacy_receipt_required','generic sale cannot bypass lots');
select set_config('test.receipt',pg_temp.run(pg_temp.sell('A',1),'50000000-0000-4000-8000-000000000500')::text,true);
select is(pg_temp.run(pg_temp.sell('A',1),'50000000-0000-4000-8000-000000000500'),current_setting('test.receipt')::jsonb,'lost response retry');
select throws_ok($$select pg_temp.run(pg_temp.sell('A',2),'50000000-0000-4000-8000-000000000500')$$,'P0001','pharmacy_key_reused','changed payload refused');
select is((pg_temp.lot('A')->>'quantity')::int,20,'strip debited once');
select set_config('test.credit_receipt',pg_temp.run(pg_temp.sell('A',1,'credit'))::text,true);
reset role;
select is((select balance from public.cash_accounts where store_id=pg_temp.shop()),9600::bigint,'cash agrees');
select is((select sum(remaining_amount) from public.debts where store_id=pg_temp.shop()),200::numeric,'customer debt agrees');
select is((select stock_value from public.products where store_id=pg_temp.shop()),400::bigint,'carrying value counted once');
set local role authenticated;
create function pg_temp.adjust(n text,a text,q int) returns jsonb language sql as $$
 select pg_temp.run(jsonb_build_object('kind',a,'lot',pg_temp.lot(n)->>'id','status',pg_temp.lot(n)->>'status','expected',pg_temp.lot(n)->>'quantity',
 'quantity',q,'payment','cash','note','مراجعة اختبار','line',current_setting('test.receipt')::jsonb#>>'{trace,0,line}'))$$;
savepoint credit_return;
select lives_ok($q$select pg_temp.run(jsonb_build_object('kind','return','lot',pg_temp.lot('A')->>'id','status',pg_temp.lot('A')->>'status','expected',pg_temp.lot('A')->>'quantity',
 'quantity',10,'payment','credit','note','اختبار مرتجع آجل','line',current_setting('test.credit_receipt')::jsonb#>>'{trace,0,line}'))$q$,'credit refund routes to credit return RPC');
reset role;
select is((select balance from public.customers where store_id=pg_temp.shop()),0::bigint,'credit refund clears matching customer debt');
select is((select balance from public.cash_accounts where store_id=pg_temp.shop()),9600::bigint,'credit refund does not withdraw cash');
select is((select sum(quantity) from public.sale_return_lines where store_id=pg_temp.shop() and jsonb_array_length(lot_allocations)=1),10::numeric,'credit refund restores exact purchase provenance');
set local role authenticated;
select is((select sum((x->>'quantity')::int) from jsonb_array_elements(public.pharmacy_snapshot(pg_temp.shop())->'lots') x
 where x->>'original'=pg_temp.lot('A')->>'id' and x->>'status'='held'),10::bigint,'credit returned medicine quarantined');
rollback to credit_return;
select pg_temp.adjust('A','return',10);
select is((select sum((x->>'quantity')::int) from jsonb_array_elements(public.pharmacy_snapshot(pg_temp.shop())->'lots') x
 where x->>'original'=pg_temp.lot('A')->>'id' and x->>'status'='held'),10::bigint,'original returned lot quarantined');
select throws_ok($$select pg_temp.adjust('A','return',10)$$,'P0001','pharmacy_return_limit','cannot restore twice');
savepoint multi_lot;
select pg_temp.run(jsonb_set(pg_temp.sell('A',3),'{lines,0,picks}',jsonb_build_array(
 jsonb_build_object('lot',pg_temp.lot('A')->>'id','quantity',10),jsonb_build_object('lot',pg_temp.lot('B')->>'id','quantity',20))));
select is((pg_temp.lot('B')->>'quantity')::int,10,'FEFO splits a sale across batches');
reset role;
select is((select count(*) from public.sale_lines where store_id=pg_temp.shop() and jsonb_array_length(lot_allocations)=1),4::bigint,'each sale line has exact purchase allocation');
select is((select sum(quantity) from public.sale_return_lines where store_id=pg_temp.shop() and jsonb_array_length(lot_allocations)=1),10::numeric,'return restores exact purchase reference');
rollback to multi_lot;
select pg_temp.adjust('A','hold',0);
select throws_ok($$select pg_temp.run(pg_temp.sell('A',1))$$,'P0001','pharmacy_refresh_required','held lot excluded');
select pg_temp.adjust('A','damage',5);
select pg_temp.adjust('A','count',3);
select is((pg_temp.lot('A')->>'quantity')::int,3,'count after damage');
savepoint supplier_return;
select pg_temp.adjust('B','supplierReturn',10);
select is((pg_temp.lot('B')->>'quantity')::int,20,'supplier return debits its own lot after another lot was damaged');
rollback to supplier_return;
savepoint recall;
select pg_temp.adjust('B','recall',0);
select throws_ok($$select pg_temp.run(pg_temp.sell('B',1))$$,'P0001','pharmacy_refresh_required','recalled stock unavailable');
select throws_ok($$select pg_temp.run(jsonb_build_object('kind','purchase','invoice','new','party','30000000-0000-4000-8000-000000000500','payment','cash',
 'lines',jsonb_build_array(jsonb_build_object('number','B','productId','20000000-0000-4000-8000-000000000500',
 'expires',pg_temp.today()+100,'quantity',1,'factor',30,'price',10))))$$,'P0001','pharmacy_lot_conflict','new invoice cannot reopen a recall');
select pg_temp.adjust('B','damage',30);
select is(pg_temp.lot('B')->>'status','recalled','destroying the last pack cannot lift a recall');
rollback to recall;
savepoint closed;
select public.apply_day_close_sync_event(pg_temp.shop(),gen_random_uuid(),pg_temp.today(),9400,9400,0,null,'pharmacy-close-day');
select throws_ok($$select pg_temp.run(pg_temp.sell('B',1))$$,'P0001','inventory_day_closed','sale after close blocked');
select throws_ok($$select pg_temp.adjust('B','count',1)$$,'P0001','inventory_day_closed','stock count after close blocked');
rollback to closed;
reset role;
update private.pharmacy_lots set expires=pg_temp.today()-1 where lot_number='B' and store_id=pg_temp.shop();
set local role authenticated;
select throws_ok($$select pg_temp.run(pg_temp.sell('B',1))$$,'P0001','pharmacy_refresh_required','server refuses expired lot');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000501',true);
select throws_ok($$select public.pharmacy_snapshot(pg_temp.shop())$$,'42501','pharmacy_access_denied','outsider');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000502',true);
select throws_ok($$select pg_temp.receive('X',80)$$,'P0001','invalid_pharmacy_operation','cashier cannot receive');
select ok(not (pg_temp.lot('B') ? 'cost'),'cashier cannot read acquisition cost');
select throws_ok($$select * from private.pharmacy_lots$$,'42501',null,'no direct lot access');
reset role;
select is((select sum(quantity) from private.pharmacy_lots where store_id=pg_temp.shop()),
 (select sum(quantity_change) from public.stock_movements where store_id=pg_temp.shop()),'lots and ledger reconcile');
update public.account_access set status='blocked' where user_id='00000000-0000-4000-8000-000000000500';
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000500',true);
select throws_ok($$select public.pharmacy_snapshot(pg_temp.shop())$$,'42501','pharmacy_access_denied','blocked synthetic owner cannot read');
select throws_ok($$select pg_temp.receive('Y',80)$$,'42501','pharmacy_access_denied','blocked synthetic owner cannot commit');
select * from finish();
rollback;
