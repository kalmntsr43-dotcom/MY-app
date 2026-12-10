begin;

select plan(5);

insert into auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values
(
  '00000000-0000-4000-8000-000000000221',
  'authenticated','authenticated','cost-owner-221@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000222',
  'authenticated','authenticated','cost-cashier-222@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

insert into public.stores(id,owner_user_id,name,activity)
values (
  '10000000-0000-4000-8000-000000000221',
  '00000000-0000-4000-8000-000000000221',
  'متجر اختبار حماية التكلفة','mixed'
);

insert into public.store_memberships(store_id,user_id,role,status)
values (
  '10000000-0000-4000-8000-000000000221',
  '00000000-0000-4000-8000-000000000222',
  'cashier','active'
);

insert into public.products(id,store_id,name,quantity,unit,last_known_cost,stock_value)
values (
  '20000000-0000-4000-8000-000000000221',
  '10000000-0000-4000-8000-000000000221',
  'منتج اختبار التكلفة',3,'piece',175,525
);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000222',true);
select set_config('request.jwt.claim.role','authenticated',true);

select ok(
  not has_column_privilege('authenticated','public.products','last_known_cost','select')
  and not has_column_privilege('authenticated','public.products','stock_value','select')
  and not has_column_privilege('authenticated','public.product_variants','unit_cost','select')
  and not has_column_privilege('authenticated','public.product_variants','stock_value','select')
  and not has_column_privilege('authenticated','public.purchase_lines','unit_cost','select')
  and not has_column_privilege('authenticated','public.sale_lines','cost','select')
  and not has_column_privilege('authenticated','public.sale_lines','cost_known','select')
  and not has_column_privilege('authenticated','public.sale_return_lines','cost','select')
  and not has_column_privilege('authenticated','public.damages','cost','select')
  and not has_column_privilege('authenticated','public.stock_movements','cost_impact','select'),
  'cashier-facing authenticated role has no direct SELECT privilege on catalog cost and valuation columns'
);

select throws_ok(
  $$ select public.read_product_sync_base(
    '10000000-0000-4000-8000-000000000221',
    '20000000-0000-4000-8000-000000000221'
  ) $$,
  '42501',
  'store_manager_required',
  'cashier cannot use the privileged product conflict-base RPC'
);

create temporary table cost_snapshot_test_state(snapshot_id uuid primary key);
grant select,insert on cost_snapshot_test_state to authenticated;

insert into cost_snapshot_test_state(snapshot_id)
select (public.begin_store_snapshot(
  '10000000-0000-4000-8000-000000000221',
  'cost-snapshot-cashier-221'
)->>'snapshot_id')::uuid;

select ok(
  exists (
    select 1
    from jsonb_array_elements(public.read_store_snapshot(
      (select snapshot_id from cost_snapshot_test_state),0,100
    )->'rows') item
    where item->>'entity_type'='product'
      and item->'row_data'->>'last_known_cost'='0'
      and item->'row_data'->>'stock_value'='0'
  ),
  'cashier snapshot redacts product cost and stock valuation values'
);

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000221',true);

select ok(
  public.read_product_sync_base(
    '10000000-0000-4000-8000-000000000221',
    '20000000-0000-4000-8000-000000000221'
  )->>'last_known_cost'='175'
  and public.read_product_sync_base(
    '10000000-0000-4000-8000-000000000221',
    '20000000-0000-4000-8000-000000000221'
  )->>'stock_value'='525',
  'store owner can retrieve cost fields through the manager-only RPC'
);

select diag(
  coalesce((
    select string_agg(
      format('%s.%s: %s', c.conrelid::regclass, c.conname, pg_get_constraintdef(c.oid)),
      E'\\n'
    )
    from pg_constraint c
    where c.contype='f'
      and c.connamespace='public'::regnamespace
      and not exists (
        select 1
        from pg_index i
        where i.indrelid=c.conrelid
          and i.indisvalid
          and i.indpred is null
          and i.indnkeyatts >= cardinality(c.conkey)
          and (
            select array_agg(k.attnum::smallint order by k.ord)
            from unnest(i.indkey::smallint[]) with ordinality k(attnum,ord)
            where k.ord <= cardinality(c.conkey)
          ) = c.conkey
      )
  ), 'No missing FK indexes')
);

select is(
  (
    select count(*)::integer
    from pg_constraint c
    where c.contype='f'
      and c.connamespace='public'::regnamespace
      and not exists (
        select 1
        from pg_index i
        where i.indrelid=c.conrelid
          and i.indisvalid
          and i.indpred is null
          and i.indnkeyatts >= cardinality(c.conkey)
          and (
            select array_agg(k.attnum::smallint order by k.ord)
            from unnest(i.indkey::smallint[]) with ordinality k(attnum,ord)
            where k.ord <= cardinality(c.conkey)
          ) = c.conkey
      )
  ),
  0,
  'every foreign key has a supporting leading-column index'
);

select * from finish();
rollback;
