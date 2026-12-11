begin;

select plan(6);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values
(
  '00000000-0000-4000-8000-000000000231',
  'authenticated','authenticated','change-cost-owner@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000232',
  'authenticated','authenticated','change-cost-cashier@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values (
  '10000000-0000-4000-8000-000000000231',
  '00000000-0000-4000-8000-000000000231',
  'متجر اختبار حماية التغييرات','mixed'
);

insert into public.store_memberships(store_id,user_id,role,status)
values (
  '10000000-0000-4000-8000-000000000231',
  '00000000-0000-4000-8000-000000000232',
  'cashier','active'
);

insert into public.products(
  id,store_id,name,quantity,unit,last_known_cost,stock_value
) values (
  '20000000-0000-4000-8000-000000000231',
  '10000000-0000-4000-8000-000000000231',
  'منتج اختبار التكلفة',5,'piece',80,400
);

insert into public.stock_movements(store_id,product_id,date_key,movement_type,quantity_change,cost_impact,carrying_value_impact,reference_id)
values ('10000000-0000-4000-8000-000000000231','20000000-0000-4000-8000-000000000231',date '2026-12-08','opening',5,400,400,'20000000-0000-4000-8000-000000000231');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000232',true);
select set_config('request.jwt.claim.role','authenticated',true);

select is(
  (
    select (change_row->'row_data'->>'last_known_cost')::bigint
    from jsonb_array_elements(
      public.read_store_changes(
        '10000000-0000-4000-8000-000000000231',0,100
      )->'transactions'
    ) transaction_row
    cross join lateral jsonb_array_elements(transaction_row->'changes') change_row
    where change_row->>'entity_type'='product'
    limit 1
  ),
  0::bigint,
  'cashier incremental feed redacts product last known cost'
);

select is(
  (
    select (change_row->'row_data'->>'stock_value')::bigint
    from jsonb_array_elements(
      public.read_store_changes(
        '10000000-0000-4000-8000-000000000231',0,100
      )->'transactions'
    ) transaction_row
    cross join lateral jsonb_array_elements(transaction_row->'changes') change_row
    where change_row->>'entity_type'='product'
    limit 1
  ),
  0::bigint,
  'cashier incremental feed redacts product stock valuation'
);

select is(
  (select change_row->'row_data'->'carrying_value_impact'
   from jsonb_array_elements(public.read_store_changes('10000000-0000-4000-8000-000000000231',0,100)->'transactions') transaction_row
   cross join lateral jsonb_array_elements(transaction_row->'changes') change_row
   where change_row->>'entity_type'='stockMovement' limit 1),
  'null'::jsonb,'cashier incremental feed redacts actual carrying impact'
);
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000231',true);

select is(
  (
    select (change_row->'row_data'->>'last_known_cost')::bigint
    from jsonb_array_elements(
      public.read_store_changes(
        '10000000-0000-4000-8000-000000000231',0,100
      )->'transactions'
    ) transaction_row
    cross join lateral jsonb_array_elements(transaction_row->'changes') change_row
    where change_row->>'entity_type'='product'
    limit 1
  ),
  80::bigint,
  'owner incremental feed retains product cost'
);

select is(
  (
    select (change_row->'row_data'->>'stock_value')::bigint
    from jsonb_array_elements(
      public.read_store_changes(
        '10000000-0000-4000-8000-000000000231',0,100
      )->'transactions'
    ) transaction_row
    cross join lateral jsonb_array_elements(transaction_row->'changes') change_row
    where change_row->>'entity_type'='product'
    limit 1
  ),
  400::bigint,
  'owner incremental feed retains product stock valuation'
);

select is(
  (select (change_row->'row_data'->>'carrying_value_impact')::bigint
   from jsonb_array_elements(public.read_store_changes('10000000-0000-4000-8000-000000000231',0,100)->'transactions') transaction_row
   cross join lateral jsonb_array_elements(transaction_row->'changes') change_row
   where change_row->>'entity_type'='stockMovement' limit 1),
  400::bigint,'owner incremental feed retains actual carrying impact'
);
select * from finish();
rollback;
