begin;

select no_plan();

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values
(
  '00000000-0000-4000-8000-000000000294',
  'authenticated','authenticated','restaurant-finance-owner-294@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000295',
  'authenticated','authenticated','restaurant-finance-cashier-295@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values (
  '10000000-0000-4000-8000-000000000294',
  '00000000-0000-4000-8000-000000000294',
  'Restaurant financial test','restaurant'
);

insert into public.store_memberships(store_id,user_id,role,status)
values (
  '10000000-0000-4000-8000-000000000294',
  '00000000-0000-4000-8000-000000000295',
  'cashier','active'
);

insert into public.customers(id,store_id,name,phone,credit_limit,balance)
values (
  '50000000-0000-4000-8000-000000000294',
  '10000000-0000-4000-8000-000000000294',
  'عميل اختبار المطعم',null,100000,0
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000294',true);
select set_config('request.jwt.claim.role','authenticated',true);

select lives_ok(
  $$ select public.save_restaurant_menu_item(
    '10000000-0000-4000-8000-000000000294',
    '20000000-0000-4000-8000-000000000294',
    'وجبة مالية','وجبات',
    '[{"id":"30000000-0000-4000-8000-000000000294","label":"نفر","priceYer":5000,"active":true,"sortOrder":0}]'::jsonb,
    '[{"id":"40000000-0000-4000-8000-000000000294","label":"زيادة","priceYer":1000,"active":true,"sortOrder":0}]'::jsonb,
    true
  ) $$,
  'owner can save restaurant menu'
);


create function pg_temp.shop() returns uuid language sql as $$select '10000000-0000-4000-8000-000000000294'::uuid$$;
create function pg_temp.customer() returns uuid language sql as $$select '50000000-0000-4000-8000-000000000294'::uuid$$;
create function pg_temp.today() returns date language sql as $$select (now() at time zone 'Asia/Aden')::date$$;
create function pg_temp.order_for(k text) returns uuid language plpgsql as $$
declare o uuid;
begin
 o:=(public.create_restaurant_order(pg_temp.shop(),k,null,null,null,
 '[{"menuItemId":"20000000-0000-4000-8000-000000000294","portionId":"30000000-0000-4000-8000-000000000294","quantity":2,"addons":[{"addonId":"40000000-0000-4000-8000-000000000294"}]}]'::jsonb)->>'orderId')::uuid;
 perform public.set_restaurant_order_status(pg_temp.shop(),o,'preparing');
 perform public.set_restaurant_order_status(pg_temp.shop(),o,'ready');
 perform public.set_restaurant_order_status(pg_temp.shop(),o,'delivered');
 return o;
end;$$;
-- REST06: exercise chronological and financial guards in an independent branch.
savepoint rest06_guards;
select set_config('rest06.order',pg_temp.order_for('rest06-order-294')::text,true);
select throws_ok($q$select public.settle_restaurant_order(pg_temp.shop(),current_setting('rest06.order')::uuid,pg_temp.today()-1,0,pg_temp.customer())$q$,'P0001','restaurant_settlement_date_invalid','cannot settle before order creation');
select throws_ok($q$select public.settle_restaurant_order(pg_temp.shop(),current_setting('rest06.order')::uuid,pg_temp.today()+1,0,pg_temp.customer())$q$,'P0001','restaurant_settlement_date_invalid','cannot post a new future settlement');
reset role;
update public.customers set balance=100 where id=pg_temp.customer();
set local role authenticated;
select throws_ok($q$select public.settle_restaurant_order(pg_temp.shop(),current_setting('rest06.order')::uuid,pg_temp.today(),0,pg_temp.customer())$q$,'P0001','party_balance_does_not_match_debt_ledger','restaurant credit requires reconciled customer debt');
select is((select count(*) from public.sales where store_id=pg_temp.shop()),0::bigint,'rejected settlements create no sale');
reset role;
update public.customers set balance=0 where id=pg_temp.customer();
set local role authenticated;
select lives_ok($q$select public.settle_restaurant_order(pg_temp.shop(),current_setting('rest06.order')::uuid,pg_temp.today(),4000,pg_temp.customer())$q$,'valid mixed settlement');
reset role;
update public.customers set balance=8100 where id=pg_temp.customer();
set local role authenticated;
select is((public.settle_restaurant_order(pg_temp.shop(),current_setting('rest06.order')::uuid,pg_temp.today()+1,4000,pg_temp.customer())->>'replayed')::boolean,true,'completed receipt replays even after later debt inconsistency');
select throws_ok($q$select public.cancel_restaurant_order(pg_temp.shop(),current_setting('rest06.order')::uuid,'test mismatch','rest06-refund-294')$q$,'P0001','party_balance_does_not_match_debt_ledger','refund rejects mismatched account');
select is((select balance from public.cash_accounts where store_id=pg_temp.shop()),4000::bigint,'failed refund leaves original cash intact');
select is((select status from public.sales where store_id=pg_temp.shop() and restaurant_order_id=current_setting('rest06.order')::uuid),'confirmed','failed refund leaves invoice confirmed');
reset role;
update public.customers set balance=7000 where id=pg_temp.customer();
update public.debts set remaining_amount=7000 where store_id=pg_temp.shop() and customer_id=pg_temp.customer();
set local role authenticated;
select throws_ok($q$select public.cancel_restaurant_order(pg_temp.shop(),current_setting('rest06.order')::uuid,'test mismatch','rest06-refund-294')$q$,'P0001','restaurant_invoice_debt_mismatch','refund refuses missing collection allocation even if account matches debt');
reset role;
update public.customers set balance=8000 where id=pg_temp.customer();
update public.debts set remaining_amount=8000 where store_id=pg_temp.shop() and customer_id=pg_temp.customer();
update public.cash_accounts set balance=9007199254740991 where store_id=pg_temp.shop();
set local role authenticated;
select set_config('rest06.cash',pg_temp.order_for('rest06-cash-294')::text,true);
select throws_ok($q$select public.settle_restaurant_order(pg_temp.shop(),current_setting('rest06.cash')::uuid,pg_temp.today(),12000,null)$q$,'P0001','restaurant_cash_balance_out_of_safe_range','cash settlement refuses unsafe balance');
select is((select count(*) from public.sales where store_id=pg_temp.shop()),1::bigint,'overflow rolls back new sale');
rollback to rest06_guards;

select set_config('db01.credit_order',pg_temp.order_for('db01-credit-order-294')::text,true);
reset role;
update public.customers set credit_limit=1000 where id=pg_temp.customer();
set local role authenticated;
select throws_ok($q$select public.settle_restaurant_order(pg_temp.shop(),current_setting('db01.credit_order')::uuid,pg_temp.today(),0,pg_temp.customer())$q$,'P0001','customer_credit_limit_exceeded','over-limit settlement is rejected before posting');
select is((select balance from public.customers where id=pg_temp.customer()),0::bigint,'over-limit settlement changes no customer balance');
select is((select count(*) from public.sales where store_id=pg_temp.shop()),0::bigint,'over-limit settlement creates no sale');
reset role;
update public.customers set credit_limit=12000 where id=pg_temp.customer();
set local role authenticated;
select lives_ok($q$select public.settle_restaurant_order(pg_temp.shop(),current_setting('db01.credit_order')::uuid,pg_temp.today(),0,pg_temp.customer())$q$,'exact credit limit is permitted');
select set_config('db01.cash_order',pg_temp.order_for('db01-cash-order-294')::text,true);
select lives_ok($q$select public.settle_restaurant_order(pg_temp.shop(),current_setting('db01.cash_order')::uuid,pg_temp.today(),12000,null)$q$,'cash order settles');
select lives_ok($q$select public.post_cash_adjustment_with_policy(pg_temp.shop(),pg_temp.today(),'out',12000,'test owner withdrawal','db01-withdraw-294',false)$q$,'cash exhausted by authorized withdrawal');
select throws_ok($q$select public.cancel_restaurant_order(pg_temp.shop(),current_setting('db01.cash_order')::uuid,'test refund','db01-refund-294')$q$,'P0001','insufficient_cash_balance_for_refund','refund cannot create unapproved deficit');
select is((select balance from public.cash_accounts where store_id=pg_temp.shop()),0::bigint,'failed refund does not create deficit');
select is((select status from public.sales where store_id=pg_temp.shop() and restaurant_order_id=current_setting('db01.cash_order')::uuid),'confirmed','failed refund does not cancel invoice');
select lives_ok($q$select public.post_cash_adjustment_with_policy(pg_temp.shop(),pg_temp.today(),'in',12000,'test cash restored','db01-deposit-294',false)$q$,'cash made available');
select lives_ok($q$select public.cancel_restaurant_order(pg_temp.shop(),current_setting('db01.cash_order')::uuid,'test refund','db01-refund-294')$q$,'funded refund allowed');
select is((select restaurant_cancelled_date_key from public.sales where store_id=pg_temp.shop() and restaurant_order_id=current_setting('db01.cash_order')::uuid),pg_temp.today(),'authoritative cancellation business date saved');
-- DB01-002/003/004/005: independent mixed-payment and partial-collection branches.
savepoint mixed_refund;
reset role;
update public.customers set credit_limit=19999 where id=pg_temp.customer();
set local role authenticated;
select set_config('db01.mixed_order',pg_temp.order_for('db01-mixed-order-294')::text,true);
select throws_ok($q$select public.settle_restaurant_order(pg_temp.shop(),current_setting('db01.mixed_order')::uuid,pg_temp.today(),4000,pg_temp.customer())$q$,'P0001','customer_credit_limit_exceeded','existing debt plus new credit one riyal over limit is rejected');
reset role;
update public.customers set credit_limit=20000 where id=pg_temp.customer();
set local role authenticated;
select lives_ok($q$select public.settle_restaurant_order(pg_temp.shop(),current_setting('db01.mixed_order')::uuid,pg_temp.today(),4000,pg_temp.customer())$q$,'existing debt plus mixed sale may reach exact credit limit');
select is((select balance from public.customers where id=pg_temp.customer()),20000::bigint,'mixed settlement adds only the credit share');
select set_config('db01.mixed_debt',(select d.id::text from public.debts d join public.sales s on s.id=d.reference_id and s.store_id=d.store_id where d.store_id=pg_temp.shop() and s.restaurant_order_id=current_setting('db01.mixed_order')::uuid),true);
select lives_ok($q$select public.post_payment(pg_temp.shop(),pg_temp.today(),'customer',pg_temp.customer(),2000,'db01-mixed-payment-294',
 jsonb_build_array(jsonb_build_object('allocation_id','66000000-0000-4000-8000-000000000294','allocation_order',1,'debt_id',current_setting('db01.mixed_debt')::uuid,'amount',2000)),null,null)$q$,'collect part of the mixed invoice debt');
select is((select balance from public.cash_accounts where store_id=pg_temp.shop()),6000::bigint,'cash received includes original cash and subsequent collection');
select is((select remaining_amount from public.debts where id=current_setting('db01.mixed_debt')::uuid),6000::bigint,'partial payment reduces only the matching debt');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000295',true);
select throws_ok($q$select public.cancel_restaurant_order(pg_temp.shop(),current_setting('db01.mixed_order')::uuid,'cashier refund attempt','db01-mixed-refund-294')$q$,'P0001','restaurant_refund_role_not_allowed','cashier cannot cancel settled mixed invoice');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000294',true);
select is((public.cancel_restaurant_order(pg_temp.shop(),current_setting('db01.mixed_order')::uuid,'owner refund','db01-mixed-refund-294')->>'refundAmount')::bigint,6000::bigint,'refund includes collected cash only');
select is((select balance from public.cash_accounts where store_id=pg_temp.shop()),0::bigint,'mixed refund returns exactly received cash');
select is((select balance from public.customers where id=pg_temp.customer()),12000::bigint,'mixed refund leaves other invoice debt untouched');
select is((select remaining_amount from public.debts where id=current_setting('db01.mixed_debt')::uuid),0::bigint,'remaining mixed invoice debt extinguished');
rollback to mixed_refund;

savepoint closed_mixed_cash;
reset role;
update public.customers set credit_limit=20000 where id=pg_temp.customer();
set local role authenticated;
select set_config('db01.closed_cash',pg_temp.order_for('db01-closed-cash-294')::text,true);
select set_config('db01.closed_mixed',pg_temp.order_for('db01-closed-mixed-294')::text,true);
select lives_ok($q$select public.settle_restaurant_order(pg_temp.shop(),current_setting('db01.closed_cash')::uuid,pg_temp.today(),12000,null)$q$,'fund cash invoice before closing');
select lives_ok($q$select public.settle_restaurant_order(pg_temp.shop(),current_setting('db01.closed_mixed')::uuid,pg_temp.today(),4000,pg_temp.customer())$q$,'fund mixed invoice before closing');
select lives_ok($q$select public.apply_day_close_sync_event(pg_temp.shop(),'55000000-0000-4000-8000-000000000295',pg_temp.today(),16000,16000,0,null,'db01-close-mixed-294')$q$,'close with exact cash');
select throws_ok($q$select public.cancel_restaurant_order(pg_temp.shop(),current_setting('db01.closed_cash')::uuid,'late cash refund','db01-late-cash-294')$q$,'P0001','inventory_day_closed','cash cancellation blocked after close');
select throws_ok($q$select public.cancel_restaurant_order(pg_temp.shop(),current_setting('db01.closed_mixed')::uuid,'late mixed refund','db01-late-mixed-294')$q$,'P0001','inventory_day_closed','mixed cancellation blocked after close');
select is((select balance from public.cash_accounts where store_id=pg_temp.shop()),16000::bigint,'rejected closed cancellations retain cash');
select is((select balance from public.customers where id=pg_temp.customer()),20000::bigint,'rejected closed cancellations retain debt');
select is((select count(*) from public.sales where store_id=pg_temp.shop() and restaurant_order_id in (current_setting('db01.closed_cash')::uuid,current_setting('db01.closed_mixed')::uuid) and status='confirmed'),2::bigint,'both closed invoices remain confirmed');
rollback to closed_mixed_cash;
select lives_ok($q$select public.apply_day_close_sync_event(pg_temp.shop(),'55000000-0000-4000-8000-000000000294',pg_temp.today(),0,0,0,null,'db01-close-294')$q$,'close exact cash after refunded order');
select throws_ok($q$select public.cancel_restaurant_order(pg_temp.shop(),current_setting('db01.credit_order')::uuid,'test credit cancellation','db01-credit-refund-294')$q$,'P0001','inventory_day_closed','zero-cash credit cancellation rejected on closed day');
select is((select balance from public.customers where id=pg_temp.customer()),12000::bigint,'closed-day rejection retains full customer balance');
select is((select remaining_amount from public.debts where store_id=pg_temp.shop() and customer_id=pg_temp.customer()),12000::bigint,'closed-day rejection retains full debt');
select is((select status from public.sales where store_id=pg_temp.shop() and restaurant_order_id=current_setting('db01.credit_order')::uuid),'confirmed','closed-day rejection retains sale');
select is((public.cancel_restaurant_order(pg_temp.shop(),current_setting('db01.cash_order')::uuid,'test refund','db01-refund-294')->>'replayed')::boolean,true,'completed cancellation replay works after close');
select is((public.settle_restaurant_order(pg_temp.shop(),current_setting('db01.credit_order')::uuid,pg_temp.today(),0,pg_temp.customer())->>'replayed')::boolean,true,'completed settlement replay works after close');
select * from finish();
rollback;
