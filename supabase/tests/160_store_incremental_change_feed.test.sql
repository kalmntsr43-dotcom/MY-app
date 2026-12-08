begin;

select plan(10);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values
(
  '00000000-0000-4000-8000-000000000171',
  'authenticated','authenticated','pull-owner@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000172',
  'authenticated','authenticated','pull-other@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values
(
  '10000000-0000-4000-8000-000000000171',
  '00000000-0000-4000-8000-000000000171',
  'متجر اختبار السحب','mixed'
),
(
  '10000000-0000-4000-8000-000000000172',
  '00000000-0000-4000-8000-000000000172',
  'متجر آخر','mixed'
);

insert into public.products(id,store_id,name,quantity,unit)
values (
  '20000000-0000-4000-8000-000000000171',
  '10000000-0000-4000-8000-000000000171',
  'منتج قبل التعديل',5,'piece'
);

insert into public.customers(id,store_id,name)
values (
  '30000000-0000-4000-8000-000000000171',
  '10000000-0000-4000-8000-000000000171',
  'عميل قبل التعديل'
);

create temporary table pull_test_state (
  start_revision bigint,
  first_page jsonb,
  second_page jsonb
);
grant select,insert,update on pull_test_state to authenticated;

insert into pull_test_state(start_revision)
select revision from public.store_sync_state
where store_id='10000000-0000-4000-8000-000000000171';

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000171',true);
select set_config('request.jwt.claim.role','authenticated',true);

update public.products
set name='منتج بعد التعديل',retail_price=120
where id='20000000-0000-4000-8000-000000000171';

update public.customers
set name='عميل بعد التعديل'
where id='30000000-0000-4000-8000-000000000171';

update pull_test_state
set first_page=public.read_store_changes(
  '10000000-0000-4000-8000-000000000171',
  start_revision,
  1
);

select is(
  (select jsonb_array_length(first_page->'transactions') from pull_test_state),
  1,
  'one database transaction is returned as one complete revision'
);

select is(
  (select (first_page->>'next_revision')::bigint from pull_test_state),
  (select start_revision+1 from pull_test_state),
  'cursor advances by one committed store revision'
);

select is(
  (select jsonb_array_length(first_page->'transactions'->0->'changes') from pull_test_state),
  2,
  'all changed entities in the same transaction are grouped together'
);

select ok(
  (select first_page->'transactions'->0->'changes' @> '[{"entity_type":"product","operation":"upsert"}]'::jsonb from pull_test_state)
  and
  (select first_page->'transactions'->0->'changes' @> '[{"entity_type":"customer","operation":"upsert"}]'::jsonb from pull_test_state),
  'change feed contains typed full-row upserts'
);

update public.products
set retail_price=140
where id='20000000-0000-4000-8000-000000000171';

update pull_test_state
set second_page=public.read_store_changes(
  '10000000-0000-4000-8000-000000000171',
  (first_page->>'next_revision')::bigint,
  1
);

select is(
  jsonb_array_length((select second_page->'transactions' from pull_test_state)),
  1,
  'a later commit is available after the previous cursor'
);

select ok(
  not (select (second_page->>'has_more')::boolean from pull_test_state),
  'has_more is false when the cursor has reached the current end'
);

select throws_ok(
  $$ select public.read_store_changes(
       '10000000-0000-4000-8000-000000000172',0,10
     ) $$,
  '42501',
  'store_access_denied',
  'a member cannot pull another store change feed'
);

select throws_ok(
  $$ select public.read_store_changes(
       '10000000-0000-4000-8000-000000000171',0,101
     ) $$,
  '22023',
  'invalid_store_changes_cursor',
  'transaction page size above the limit is rejected'
);

select ok(
  not has_function_privilege(
    'anon','public.read_store_changes(uuid,bigint,integer)','execute'
  ),
  'anonymous users cannot execute incremental pull'
);

select is(
  (select count(*)::integer from public.store_sync_change_log
   where store_id='10000000-0000-4000-8000-000000000171'
     and revision=(select start_revision+1 from pull_test_state)),
  2,
  'one revision retains every row change without splitting the transaction'
);

select * from finish();
rollback;
