-- Test-only fixture seeder. Run only after install-test-adapter.sql
-- against a fresh disposable local phase14_test_* database.
-- PHASE14_USER_A_ID and PHASE14_USER_B_ID must be pre-created local auth.users.
\if :{?PHASE14_USER_A_ID}
\else
  \echo 'Set PHASE14_USER_A_ID to a local auth.users UUID.'
  \quit 64
\endif
\if :{?PHASE14_USER_B_ID}
\else
  \echo 'Set PHASE14_USER_B_ID to a different local auth.users UUID.'
  \quit 64
\endif

do $guard$
begin
  if left(current_database(),13) <> 'phase14_test_' then
    raise exception 'refusing_non_phase14_test_database';
  end if;
  -- Client URL locality is enforced by the shell runner; Docker may expose
  -- a private container address through inet_server_addr().
end;
$guard$;

select (:'PHASE14_USER_A_ID'::uuid <> :'PHASE14_USER_B_ID'::uuid) as users_are_distinct \gset
\if :users_are_distinct
\else
  \echo 'PHASE14 requires two different local auth.users identities.'
  \quit 64
\endif
select exists(select 1 from auth.users where id=:'PHASE14_USER_A_ID'::uuid) as user_a_exists,
       exists(select 1 from auth.users where id=:'PHASE14_USER_B_ID'::uuid) as user_b_exists \gset
\if :user_a_exists
\else
  \echo 'PHASE14_USER_A_ID does not exist in this local auth.users table.'
  \quit 64
\endif
\if :user_b_exists
\else
  \echo 'PHASE14_USER_B_ID does not exist in this local auth.users table.'
  \quit 64
\endif

select gen_random_uuid() as run_id \gset
select gen_random_uuid() as store_last \gset
select gen_random_uuid() as store_debt \gset
select gen_random_uuid() as store_mix \gset
select gen_random_uuid() as product_last \gset
select gen_random_uuid() as customer_debt \gset
select gen_random_uuid() as debt_customer \gset
select gen_random_uuid() as product_mix \gset
select gen_random_uuid() as supplier_mix \gset
select gen_random_uuid() as sale_last_a \gset
select gen_random_uuid() as sale_last_b \gset
select gen_random_uuid() as line_last_a \gset
select gen_random_uuid() as line_last_b \gset
select gen_random_uuid() as payment_debt_a \gset
select gen_random_uuid() as payment_debt_b \gset
select gen_random_uuid() as alloc_debt_a \gset
select gen_random_uuid() as alloc_debt_b \gset
select gen_random_uuid() as sale_mix \gset
select gen_random_uuid() as line_sale_mix \gset
select gen_random_uuid() as purchase_mix \gset
select gen_random_uuid() as line_purchase_mix \gset
select gen_random_uuid() as debt_purchase_local \gset
select gen_random_uuid() as payment_supplier \gset
select gen_random_uuid() as alloc_supplier \gset
select gen_random_uuid() as customer_reference \gset

begin;

insert into public.stores(id,owner_user_id,name,activity,currency_code,prevent_negative_stock)
values
  (:'store_last'::uuid,:'PHASE14_USER_A_ID'::uuid,'PHASE14 last-unit fixture','grocery','YER',true),
  (:'store_debt'::uuid,:'PHASE14_USER_A_ID'::uuid,'PHASE14 debt fixture','grocery','YER',true),
  (:'store_mix'::uuid,:'PHASE14_USER_A_ID'::uuid,'PHASE14 sale-purchase fixture','grocery','YER',true);

insert into public.store_memberships(store_id,user_id,role,status)
values
  (:'store_last'::uuid,:'PHASE14_USER_B_ID'::uuid,'manager','active'),
  (:'store_debt'::uuid,:'PHASE14_USER_B_ID'::uuid,'manager','active'),
  (:'store_mix'::uuid,:'PHASE14_USER_B_ID'::uuid,'manager','active');

insert into public.products(id,store_id,name,quantity,unit,stock_value,last_known_cost,retail_price,wholesale_price)
values
  (:'product_last'::uuid,:'store_last'::uuid,'PHASE14 last unit',1,'piece',100,100,150,120),
  (:'product_mix'::uuid,:'store_mix'::uuid,'PHASE14 sale purchase',5,'piece',500,100,150,120);

insert into public.customers(id,store_id,name,balance)
values (:'customer_debt'::uuid,:'store_debt'::uuid,'PHASE14 payment customer',100);

insert into public.debts(id,store_id,party_type,customer_id,reference_id,original_amount,remaining_amount,date_key,settled)
values (:'debt_customer'::uuid,:'store_debt'::uuid,'customer',:'customer_debt'::uuid,:'customer_reference'::uuid,100,100,current_date,false);

insert into public.suppliers(id,store_id,name,balance)
values (:'supplier_mix'::uuid,:'store_mix'::uuid,'PHASE14 settlement supplier',0);

insert into public.cash_accounts(store_id,balance,opening_balance,opened_date_key)
values
  (:'store_last'::uuid,0,0,current_date),
  (:'store_debt'::uuid,0,0,current_date),
  (:'store_mix'::uuid,1000,1000,current_date);

-- Consistent opening ledger; this is a fixture, not a purchase/settlement event.
insert into public.cash_movements(store_id,date_key,movement_type,amount,direction,description,idempotency_key,created_by)
values (:'store_mix'::uuid,current_date,'opening',1000,'in','PHASE14 opening fixture','phase14-opening-'||:'run_id',:'PHASE14_USER_A_ID'::uuid);

insert into phase14_test.fixtures(run_id,scenario,session_name,actor_user_id,store_id,payload)
values
  (:'run_id'::uuid,'last_unit_sale','A',:'PHASE14_USER_A_ID'::uuid,:'store_last'::uuid,
   jsonb_build_object('sale',jsonb_build_object(
     'store_id',:'store_last','local_sale_id',:'sale_last_a','local_debt_id','',
     'date_key',current_date,'subtotal',150,'discount',0,'total',150,'cash_paid',150,'credit_paid',0,
     'event_key','phase14-last-sale-a-'||:'run_id',
     'lines',jsonb_build_array(jsonb_build_object('line_id',:'line_last_a','product_id',:'product_last',
       'quantity',1,'entered_quantity',1,'entered_unit','piece','conversion_factor_snapshot',1,
       'unit_price',150,'line_total',150)),
     'customer_id',''
   ))),
  (:'run_id'::uuid,'last_unit_sale','B',:'PHASE14_USER_B_ID'::uuid,:'store_last'::uuid,
   jsonb_build_object('sale',jsonb_build_object(
     'store_id',:'store_last','local_sale_id',:'sale_last_b','local_debt_id','',
     'date_key',current_date,'subtotal',150,'discount',0,'total',150,'cash_paid',150,'credit_paid',0,
     'event_key','phase14-last-sale-b-'||:'run_id',
     'lines',jsonb_build_array(jsonb_build_object('line_id',:'line_last_b','product_id',:'product_last',
       'quantity',1,'entered_quantity',1,'entered_unit','piece','conversion_factor_snapshot',1,
       'unit_price',150,'line_total',150)),
     'customer_id',''
   ))),
  (:'run_id'::uuid,'concurrent_debt_payments','A',:'PHASE14_USER_A_ID'::uuid,:'store_debt'::uuid,
   jsonb_build_object('payment',jsonb_build_object(
     'store_id',:'store_debt','local_payment_id',:'payment_debt_a',
     'event_key','phase14-debt-payment-a-'||:'run_id','date_key',current_date,
     'party_type','customer','party_id',:'customer_debt','amount',70,'channel','cash','note','phase14 fixture',
     'allocations',jsonb_build_array(jsonb_build_object('allocation_id',:'alloc_debt_a','allocation_order',1,'debt_id',:'debt_customer','amount',70))
   ))),
  (:'run_id'::uuid,'concurrent_debt_payments','B',:'PHASE14_USER_B_ID'::uuid,:'store_debt'::uuid,
   jsonb_build_object('payment',jsonb_build_object(
     'store_id',:'store_debt','local_payment_id',:'payment_debt_b',
     'event_key','phase14-debt-payment-b-'||:'run_id','date_key',current_date,
     'party_type','customer','party_id',:'customer_debt','amount',70,'channel','cash','note','phase14 fixture',
     'allocations',jsonb_build_array(jsonb_build_object('allocation_id',:'alloc_debt_b','allocation_order',1,'debt_id',:'debt_customer','amount',70))
   ))),
  (:'run_id'::uuid,'sale_vs_purchase_settlement','A',:'PHASE14_USER_A_ID'::uuid,:'store_mix'::uuid,
   jsonb_build_object('sale',jsonb_build_object(
     'store_id',:'store_mix','local_sale_id',:'sale_mix','local_debt_id','',
     'date_key',current_date,'subtotal',150,'discount',0,'total',150,'cash_paid',150,'credit_paid',0,
     'event_key','phase14-mix-sale-'||:'run_id',
     'lines',jsonb_build_array(jsonb_build_object('line_id',:'line_sale_mix','product_id',:'product_mix',
       'quantity',1,'entered_quantity',1,'entered_unit','piece','conversion_factor_snapshot',1,
       'unit_price',150,'line_total',150)),
     'customer_id',''
   ))),
  (:'run_id'::uuid,'sale_vs_purchase_settlement','B',:'PHASE14_USER_B_ID'::uuid,:'store_mix'::uuid,
   jsonb_build_object(
     'purchase',jsonb_build_object(
       'store_id',:'store_mix','local_purchase_id',:'purchase_mix','local_debt_id',:'debt_purchase_local',
       'date_key',current_date,'total',200,'cash_paid',100,'credit_paid',100,
       'event_key','phase14-mix-purchase-'||:'run_id','supplier_id',:'supplier_mix',
       'lines',jsonb_build_array(jsonb_build_object('line_id',:'line_purchase_mix','product_id',:'product_mix',
         'quantity',2,'entered_quantity',2,'entered_unit','piece','conversion_factor_snapshot',1,
         'unit_cost',100,'line_total',200))
     ),
     'supplier_payment',jsonb_build_object(
       'store_id',:'store_mix','local_payment_id',:'payment_supplier',
       'event_key','phase14-mix-supplier-payment-'||:'run_id','date_key',current_date,
       'party_id',:'supplier_mix','amount',100,'channel','cash','note','phase14 sequential settlement',
       'allocations',jsonb_build_array(jsonb_build_object('allocation_id',:'alloc_supplier','allocation_order',1,'debt_id','pending','amount',100))
     )
   ));

commit;

select format('PHASE14_FIXTURES run_id=%s status=prepared',:'run_id') as fixture_status;
