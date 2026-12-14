begin;
select no_plan();
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values('00000000-0000-4000-8000-000000000505','authenticated','authenticated','sale05-505@example.test','',now(),'{}','{}',now(),now());
insert into public.stores(id,owner_user_id,name,activity)
values('10000000-0000-4000-8000-000000000505','00000000-0000-4000-8000-000000000505','SALE05 disposable store','mixed');
insert into public.products(id,store_id,name,unit,quantity,stock_value,last_known_cost,retail_price)
values('20000000-0000-4000-8000-000000000505','10000000-0000-4000-8000-000000000505','Product','piece',0,0,0,150);
insert into public.customers(id,store_id,name,balance)
values('40000000-0000-4000-8000-000000000505','10000000-0000-4000-8000-000000000505','Customer',0);
insert into public.suppliers(id,store_id,name,balance)
values('40000000-0000-4000-8000-000000000506','10000000-0000-4000-8000-000000000505','Supplier',0);
create function pg_temp.shop() returns uuid language sql as $$select '10000000-0000-4000-8000-000000000505'::uuid$$;
create function pg_temp.sale(suffix text) returns uuid language sql as $$
select public.post_sale(pg_temp.shop(),date '2026-12-11',300,0,300,0,300,'sale05-sale-'||suffix,
 jsonb_build_array(jsonb_build_object('line_id','30000000-0000-4000-8000-000000000'||suffix,
 'product_id','20000000-0000-4000-8000-000000000505','quantity',2,'entered_quantity',2,'entered_unit','piece','unit_price',150,'line_total',300)),
 '40000000-0000-4000-8000-000000000505')
$$;
create function pg_temp.sale_id() returns uuid language sql as $$select id from public.sales where store_id=pg_temp.shop() and idempotency_key='sale05-sale-505'$$;
create function pg_temp.purchase_id() returns uuid language sql as $$select id from public.purchases where store_id=pg_temp.shop() and idempotency_key='sale05-purchase'$$;
create function pg_temp.sale_return(day date,suffix text,mode text) returns uuid language plpgsql as $$
begin
  if mode='credit' then
    return public.post_sale_credit_return(pg_temp.shop(),pg_temp.sale_id(),day,'credit',
      jsonb_build_array(jsonb_build_object('sale_line_id','30000000-0000-4000-8000-000000000505','quantity',1)),
      'sale05-return-'||suffix,'test refund');
  end if;
  return public.post_sale_return(pg_temp.shop(),pg_temp.sale_id(),day,'cash',
    jsonb_build_array(jsonb_build_object('sale_line_id','30000000-0000-4000-8000-000000000505','quantity',1)),
    'sale05-return-'||suffix,'test refund');
end;
$$;
create function pg_temp.purchase_return(day date,suffix text) returns uuid language sql as $$
select public.post_purchase_return(pg_temp.shop(),pg_temp.purchase_id(),day,'mixed',
 jsonb_build_array(jsonb_build_object('purchase_line_id','31000000-0000-4000-8000-000000000505','quantity',1)),
 'sale05-purchase-return-'||suffix,'test refund')
$$;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000505',true);
select set_config('request.jwt.claim.role','authenticated',true);
select lives_ok($q$select public.post_purchase(pg_temp.shop(),date '2026-12-10',1000,0,1000,'sale05-purchase',
 jsonb_build_array(jsonb_build_object('line_id','31000000-0000-4000-8000-000000000505','product_id','20000000-0000-4000-8000-000000000505',
 'quantity',10,'entered_quantity',10,'entered_unit','piece','unit_cost',100,'line_total',1000)),
 '40000000-0000-4000-8000-000000000506')$q$,'valid credit purchase');
select lives_ok($q$select pg_temp.sale('505')$q$,'valid reconciled credit sale');
reset role;
-- Simulate legacy inconsistency only inside this rolled-back fixture.
update public.customers set balance=400 where id='40000000-0000-4000-8000-000000000505';
update public.suppliers set balance=1100 where id='40000000-0000-4000-8000-000000000506';
set local role authenticated;
select throws_ok($q$select pg_temp.sale('506')$q$,'P0001','party_balance_does_not_match_debt_ledger','new credit sale rejects customer mismatch');
select is(pg_temp.sale('505'),pg_temp.sale_id(),'completed sale replay survives subsequent mismatch');
select throws_ok($q$select pg_temp.sale_return(date '2026-12-12','bad-credit','credit')$q$,'P0001','party_balance_does_not_match_debt_ledger','credit refund rejects mismatch');
select throws_ok($q$select pg_temp.sale_return(date '2026-12-12','bad-cash','cash')$q$,'P0001','party_balance_does_not_match_debt_ledger','cash refund rejects mismatch');
select throws_ok($q$select public.cancel_sale(pg_temp.shop(),pg_temp.sale_id(),date '2026-12-12','test cancel','sale05-cancel-bad')$q$,'P0001','party_balance_does_not_match_debt_ledger','sale cancellation rejects mismatch');
select throws_ok($q$select pg_temp.purchase_return(date '2026-12-12','bad')$q$,'P0001','party_balance_does_not_match_debt_ledger','purchase return rejects mismatch');
select throws_ok($q$select public.cancel_purchase(pg_temp.shop(),pg_temp.purchase_id(),date '2026-12-12','test cancel','sale05-purchase-cancel-bad')$q$,'P0001','party_balance_does_not_match_debt_ledger','purchase cancellation rejects mismatch');
reset role;
select is((select quantity from public.products where id='20000000-0000-4000-8000-000000000505'),8::numeric,'rejected reversals preserve stock');
select is((select sum(remaining_amount)::bigint from public.debts where store_id=pg_temp.shop() and party_type='customer'),300::bigint,'customer ledger preserved');
select is((select sum(remaining_amount)::bigint from public.debts where store_id=pg_temp.shop() and party_type='supplier'),1000::bigint,'supplier ledger preserved');
select is((select count(*) from public.operation_requests where store_id=pg_temp.shop()),2::bigint,'failed requests leave no receipt');
update public.customers set balance=300 where id='40000000-0000-4000-8000-000000000505';
update public.suppliers set balance=1000 where id='40000000-0000-4000-8000-000000000506';
set local role authenticated;
select throws_ok($q$select pg_temp.sale_return(date '2026-12-09','early-credit','credit')$q$,'P0001','reversal_before_original_invoice','credit return cannot predate sale');
select throws_ok($q$select pg_temp.sale_return(date '2026-12-09','early-cash','cash')$q$,'P0001','reversal_before_original_invoice','cash return cannot predate sale');
select throws_ok($q$select pg_temp.purchase_return(date '2026-12-09','early')$q$,'P0001','reversal_before_original_invoice','purchase return cannot predate purchase');
select throws_ok($q$select public.cancel_sale(pg_temp.shop(),pg_temp.sale_id(),date '2026-12-09','test cancel','sale05-cancel-early')$q$,'P0001','reversal_before_original_invoice','sale cancellation cannot predate sale');
select throws_ok($q$select public.cancel_purchase(pg_temp.shop(),pg_temp.purchase_id(),date '2026-12-09','test cancel','sale05-purchase-cancel-early')$q$,'P0001','reversal_before_original_invoice','purchase cancellation cannot predate purchase');
select lives_ok($q$select pg_temp.sale_return(date '2026-12-11','valid','credit')$q$,'same day valid refund');
select lives_ok($q$select pg_temp.sale_return(date '2026-12-11','valid','credit')$q$,'exact refund replay');
reset role;
select is((select balance from public.customers where id='40000000-0000-4000-8000-000000000505'),150::bigint,'customer balance decreases once');
select is((select quantity from public.products where id='20000000-0000-4000-8000-000000000505'),9::numeric,'stock restored once');
select is((select count(*) from public.sale_returns where store_id=pg_temp.shop()),1::bigint,'single refund');
select is((select count(*) from public.purchase_returns where store_id=pg_temp.shop()),0::bigint,'no rejected purchase refund');
select * from finish();
rollback;
