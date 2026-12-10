begin;

select plan(23);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values
(
  '00000000-0000-4000-8000-000000000131',
  'authenticated','authenticated','snapshot-owner@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000132',
  'authenticated','authenticated','snapshot-other@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000133',
  'authenticated','authenticated','snapshot-cashier@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values
(
  '10000000-0000-4000-8000-000000000131',
  '00000000-0000-4000-8000-000000000131',
  'متجر لقطة البيانات','mixed'
),
(
  '10000000-0000-4000-8000-000000000132',
  '00000000-0000-4000-8000-000000000132',
  'متجر مستخدم آخر','mixed'
);

insert into public.store_memberships(store_id,user_id,role,status)
values (
  '10000000-0000-4000-8000-000000000131',
  '00000000-0000-4000-8000-000000000133',
  'cashier',
  'active'
);

insert into public.products(id,store_id,name,quantity,unit)
values (
  '20000000-0000-4000-8000-000000000131',
  '10000000-0000-4000-8000-000000000131',
  'اسم المنتج قبل اللقطة',4,'piece'
);

insert into public.customers(id,store_id,name)
values (
  '30000000-0000-4000-8000-000000000131',
  '10000000-0000-4000-8000-000000000131',
  'عميل اللقطة'
);

create temporary table snapshot_test_state (
  snapshot_id uuid primary key,
  first_page jsonb
);
grant select,insert,update on snapshot_test_state to authenticated;

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000131',true);
select set_config('request.jwt.claim.role','authenticated',true);

insert into snapshot_test_state(snapshot_id)
select (public.begin_store_snapshot(
  '10000000-0000-4000-8000-000000000131',
  'snapshot-test-request-131'
)->>'snapshot_id')::uuid;

select is(
  (public.read_store_snapshot(
     (select snapshot_id from snapshot_test_state),0,10
   )->>'total_rows')::integer,
  5,
  'snapshot contains the store, business rows, and seeded identity mappings'
);

select is(
  (public.begin_store_snapshot(
    '10000000-0000-4000-8000-000000000131',
    'snapshot-test-request-131'
  )->>'snapshot_id')::uuid,
  (select snapshot_id from snapshot_test_state),
  'repeating the same request key returns the same snapshot'
);

update public.products
set name='اسم المنتج بعد اللقطة'
where id='20000000-0000-4000-8000-000000000131';

update snapshot_test_state
set first_page=public.read_store_snapshot(
  (select snapshot_id from snapshot_test_state),0,2
);

select is(
  jsonb_array_length((select first_page->'rows' from snapshot_test_state)),
  2,
  'snapshot page respects the requested page size'
);

select ok(
  exists (
    select 1
    from jsonb_array_elements((select first_page->'rows' from snapshot_test_state)) row_item
    where row_item->>'entity_type'='product'
      and row_item->'row_data'->>'name'='اسم المنتج قبل اللقطة'
  ),
  'materialized snapshot remains unchanged after the live product is updated'
);

select is(
  (select (first_page->>'next_ordinal')::integer from snapshot_test_state),
  2,
  'snapshot cursor advances to the last returned ordinal'
);

select is(
  jsonb_array_length((
    public.read_store_snapshot(
      (select snapshot_id from snapshot_test_state),2,2
    )->'rows'
  )),
  2,
  'second page returns the next two rows without duplication'
);

select is(
  (public.read_store_snapshot(
    (select snapshot_id from snapshot_test_state),2,2
  )->>'next_ordinal')::integer,
  4,
  'second page cursor advances to the fourth row'
);

select is(
  (public.read_store_snapshot(
    (select snapshot_id from snapshot_test_state),2,2
  )->>'done')::boolean,
  false,
  'snapshot remains incomplete while a final row remains'
);

select is(
  jsonb_array_length((
    public.read_store_snapshot(
      (select snapshot_id from snapshot_test_state),4,2
    )->'rows'
  )),
  1,
  'third page returns the final row'
);

select is(
  (public.read_store_snapshot(
    (select snapshot_id from snapshot_test_state),4,2
  )->>'done')::boolean,
  true,
  'last page explicitly marks the snapshot complete'
);

select throws_ok(
  $$ select public.read_store_snapshot(
       (select snapshot_id from snapshot_test_state),0,501
     ) $$,
  '22023',
  'invalid_snapshot_page_request',
  'snapshot page size above the maximum is rejected'
);

create temporary table cashier_snapshot_test_state (snapshot_id uuid primary key);
grant select,insert on cashier_snapshot_test_state to authenticated;

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000133',true);

insert into cashier_snapshot_test_state(snapshot_id)
select (public.begin_store_snapshot(
  '10000000-0000-4000-8000-000000000131',
  'snapshot-cashier-request-133'
)->>'snapshot_id')::uuid;

select is(
  (
    select item->'row_data'->>'role'
    from jsonb_array_elements(public.read_store_snapshot(
      (select snapshot_id from cashier_snapshot_test_state),0,10
    )->'rows') item
    where item->>'entity_type'='store'
  ),
  'cashier',
  'snapshot stores the requesting member role, not the store owner''s role'
);

select ok(
  public.read_store_snapshot(
    (select snapshot_id from cashier_snapshot_test_state),0,10
  ) ? 'base_revision',
  'snapshot pages expose the exact base revision for gap-free incremental pull'
);

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000131',true);

select throws_ok(
  $$ select public.begin_store_snapshot(
       '10000000-0000-4000-8000-000000000132',
       'snapshot-cross-tenant-131'
     ) $$,
  '42501',
  'store_access_denied',
  'a member cannot start a snapshot for another store'
);

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000132',true);

select throws_ok(
  $$ select public.read_store_snapshot(
       (select snapshot_id from snapshot_test_state),0,10
     ) $$,
  'P0002',
  'snapshot_not_found_or_expired',
  'another user cannot read a snapshot they do not own'
);

select is(
  public.finish_store_snapshot(
    (select snapshot_id from snapshot_test_state)
  ),
  false,
  'another user cannot finish or delete the snapshot'
);

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000131',true);

select is(
  public.finish_store_snapshot(
    (select snapshot_id from snapshot_test_state)
  ),
  true,
  'snapshot owner can finish and release the materialized snapshot'
);

select throws_ok(
  $test$ select public.read_store_snapshot(
       (select snapshot_id from snapshot_test_state),0,10
     ) $test$,
  'P0002',
  'snapshot_not_found_or_expired',
  'finished snapshot can no longer be read'
);

select throws_ok(
  $test$ select public.begin_store_snapshot(
       '10000000-0000-4000-8000-000000000131',
       'snapshot-test-request-131'
     ) $test$,
  'P0002',
  'snapshot_request_finished',
  'a finished request key cannot create a replacement snapshot'
);

create temporary table snapshot_expiry_test_state (
  snapshot_id uuid primary key,
  base_revision bigint not null
);

insert into snapshot_expiry_test_state(snapshot_id,base_revision)
select
  (result->>'snapshot_id')::uuid,
  (result->>'base_revision')::bigint
from (
  select public.begin_store_snapshot(
    '10000000-0000-4000-8000-000000000131',
    'snapshot-expiry-request-131'
  ) as result
) started;

reset role;
update snapshot_expiry_test_state
set base_revision=(
  select revision from public.store_sync_state
  where store_id='10000000-0000-4000-8000-000000000131'
);
update phase10_private.store_snapshot_requests
set expires_at=now() - interval '1 second'
where store_id='10000000-0000-4000-8000-000000000131'
  and user_id='00000000-0000-4000-8000-000000000131'
  and request_key='snapshot-expiry-request-131';
update public.store_sync_snapshots
set expires_at=now() - interval '1 second'
where id=(select snapshot_id from snapshot_expiry_test_state);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000131',true);

select throws_ok(
  $test$ select public.begin_store_snapshot(
       '10000000-0000-4000-8000-000000000131',
       'snapshot-expiry-request-131'
     ) $test$,
  'P0002',
  'snapshot_request_expired',
  'an expired request key fails closed instead of creating a new snapshot'
);

select is(
  (public.begin_store_snapshot(
    '10000000-0000-4000-8000-000000000131',
    'snapshot-after-expiry-new-key-131'
  )->>'base_revision')::bigint,
  (select base_revision from snapshot_expiry_test_state),
  'a new request key can start a snapshot at the unchanged revision boundary'
);

select isnt(
  (public.begin_store_snapshot(
    '10000000-0000-4000-8000-000000000131',
    'snapshot-after-expiry-another-key-131'
  )->>'snapshot_id')::uuid,
  (select snapshot_id from snapshot_expiry_test_state),
  'a distinct key creates a distinct snapshot rather than reusing the expired identity'
);

select ok(
  not has_function_privilege(
    'anon','public.begin_store_snapshot(uuid,text)','execute'
  ),
  'anonymous users cannot execute the snapshot RPC'
);

select * from finish();
rollback;
