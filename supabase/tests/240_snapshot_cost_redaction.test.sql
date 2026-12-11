begin;

select plan(9);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values
(
  '00000000-0000-4000-8000-000000000241',
  'authenticated','authenticated','snapshot-cost-owner@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000242',
  'authenticated','authenticated','snapshot-cost-cashier@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values (
  '10000000-0000-4000-8000-000000000241',
  '00000000-0000-4000-8000-000000000241',
  'متجر اختبار حماية اللقطات','mixed'
);

insert into public.store_memberships(store_id,user_id,role,status)
values (
  '10000000-0000-4000-8000-000000000241',
  '00000000-0000-4000-8000-000000000242',
  'cashier','active'
);

insert into public.products(
  id,store_id,name,quantity,unit,last_known_cost,stock_value
) values (
  '20000000-0000-4000-8000-000000000241',
  '10000000-0000-4000-8000-000000000241',
  'منتج اختبار اللقطة',5,'piece',80,400
);

insert into public.stock_movements(store_id,product_id,date_key,movement_type,quantity_change,cost_impact,carrying_value_impact,reference_id)
values ('10000000-0000-4000-8000-000000000241','20000000-0000-4000-8000-000000000241',date '2026-12-08','opening',5,400,400,'20000000-0000-4000-8000-000000000241');

create temporary table snapshot_cost_test_state (
  cashier_snapshot_id uuid primary key
);
grant select, insert on table snapshot_cost_test_state to authenticated;

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000242',true);
select set_config('request.jwt.claim.role','authenticated',true);

insert into snapshot_cost_test_state(cashier_snapshot_id)
select (public.begin_store_snapshot(
  '10000000-0000-4000-8000-000000000241',
  'snapshot-cost-cashier-241'
)->>'snapshot_id')::uuid;

select is(
  (
    select (item->'row_data'->>'last_known_cost')::bigint
    from jsonb_array_elements(public.read_store_snapshot(
      (select cashier_snapshot_id from snapshot_cost_test_state),0,100
    )->'rows') item
    where item->>'entity_type'='product'
  ),
  0::bigint,
  'cashier initial snapshot redacts product cost'
);

select is(
  (
    select (item->'row_data'->>'stock_value')::bigint
    from jsonb_array_elements(public.read_store_snapshot(
      (select cashier_snapshot_id from snapshot_cost_test_state),0,100
    )->'rows') item
    where item->>'entity_type'='product'
  ),
  0::bigint,
  'cashier initial snapshot redacts stock valuation'
);

select is(
  (select (item->'row_data'->>'carrying_value_impact')::bigint
   from jsonb_array_elements(public.read_store_snapshot(
     (select cashier_snapshot_id from snapshot_cost_test_state),0,100
   )->'rows') item where item->>'entity_type'='stockMovement'),
  null::bigint,'cashier cannot read carrying-value impact'
);

-- Simulate a snapshot materialized before the redaction migration.
reset role;
select is((select (row_data->>'stock_value')::bigint from public.store_sync_snapshot_rows
  where snapshot_id=(select cashier_snapshot_id from snapshot_cost_test_state) and entity_type='product'),
  0::bigint,'cashier materialized product is already redacted');
select is((select row_data->'carrying_value_impact' from public.store_sync_snapshot_rows
  where snapshot_id=(select cashier_snapshot_id from snapshot_cost_test_state) and entity_type='stockMovement'),
  'null'::jsonb,'cashier materialized carrying impact is already redacted');
update public.store_sync_snapshot_rows
set row_data = row_data || jsonb_build_object('last_known_cost',987,'stock_value',4935)
where snapshot_id=(select cashier_snapshot_id from snapshot_cost_test_state)
  and entity_type='product';
update public.store_sync_snapshot_rows set row_data=row_data||jsonb_build_object('carrying_value_impact',400)
where snapshot_id=(select cashier_snapshot_id from snapshot_cost_test_state) and entity_type='stockMovement';
set local role authenticated;

select is(
  (
    select (item->'row_data'->>'last_known_cost')::bigint
    from jsonb_array_elements(public.read_store_snapshot(
      (select cashier_snapshot_id from snapshot_cost_test_state),0,100
    )->'rows') item
    where item->>'entity_type'='product'
  ),
  0::bigint,
  'cashier cannot read cost from a legacy snapshot containing unredacted values'
);

select is(
  (select item->'row_data'->'carrying_value_impact'
   from jsonb_array_elements(public.read_store_snapshot(
     (select cashier_snapshot_id from snapshot_cost_test_state),0,100
   )->'rows') item where item->>'entity_type'='stockMovement'),
  'null'::jsonb,'read-time redaction also protects legacy carrying values'
);
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000241',true);

select is(
  (
    select (item->'row_data'->>'last_known_cost')::bigint
    from jsonb_array_elements(public.read_store_snapshot(
      (public.begin_store_snapshot(
        '10000000-0000-4000-8000-000000000241',
        'snapshot-cost-owner-241'
      )->>'snapshot_id')::uuid,0,100
    )->'rows') item
    where item->>'entity_type'='product'
  ),
  80::bigint,
  'owner snapshot retains the real product cost'
);

select is(
  (select (item->'row_data'->>'carrying_value_impact')::bigint
   from jsonb_array_elements(public.read_store_snapshot(
     (public.begin_store_snapshot('10000000-0000-4000-8000-000000000241','snapshot-cost-owner-241')->>'snapshot_id')::uuid,0,100
   )->'rows') item where item->>'entity_type'='stockMovement'),
  400::bigint,'owner snapshot retains actual carrying impact'
);
select * from finish();
rollback;
