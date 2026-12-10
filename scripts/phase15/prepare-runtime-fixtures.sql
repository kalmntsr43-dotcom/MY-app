\set ON_ERROR_STOP on
\if :{?PHASE15_OWNER_ID}
\else
  \echo 'Missing PHASE15_OWNER_ID'
  \quit 64
\endif
\if :{?PHASE15_MANAGER_ID}
\else
  \echo 'Missing PHASE15_MANAGER_ID'
  \quit 64
\endif
\if :{?PHASE15_CASHIER_ID}
\else
  \echo 'Missing PHASE15_CASHIER_ID'
  \quit 64
\endif
\if :{?PHASE15_ADMIN_ID}
\else
  \echo 'Missing PHASE15_ADMIN_ID'
  \quit 64
\endif
\if :{?PHASE15_SUSPENDED_ID}
\else
  \echo 'Missing PHASE15_SUSPENDED_ID'
  \quit 64
\endif
\if :{?PHASE15_BLOCKED_ID}
\else
  \echo 'Missing PHASE15_BLOCKED_ID'
  \quit 64
\endif
\if :{?PHASE15_OUTSIDER_ID}
\else
  \echo 'Missing PHASE15_OUTSIDER_ID'
  \quit 64
\endif
\if :{?PHASE15_STORE_ID}
\else
  \echo 'Missing PHASE15_STORE_ID'
  \quit 64
\endif
\if :{?PHASE15_PRODUCT_ID}
\else
  \echo 'Missing PHASE15_PRODUCT_ID'
  \quit 64
\endif

do $guard$
begin
  if left(current_database(),13) <> 'phase14_test_' then
    raise exception 'refusing_non_phase14_test_database';
  end if;
  if inet_server_addr() is not null
     and inet_server_addr() not in ('127.0.0.1'::inet, '::1'::inet) then
    raise exception 'refusing_non_local_postgres_server';
  end if;
end;
$guard$;

do $users$
declare
  v_ids uuid[] := array[
    :'PHASE15_OWNER_ID'::uuid, :'PHASE15_MANAGER_ID'::uuid,
    :'PHASE15_CASHIER_ID'::uuid, :'PHASE15_ADMIN_ID'::uuid,
    :'PHASE15_SUSPENDED_ID'::uuid, :'PHASE15_BLOCKED_ID'::uuid,
    :'PHASE15_OUTSIDER_ID'::uuid
  ];
begin
  if (select count(distinct x) from unnest(v_ids) x) <> 7 then
    raise exception 'phase15_requires_seven_distinct_auth_users';
  end if;
  if (select count(*) from auth.users where id = any(v_ids)) <> 7 then
    raise exception 'phase15_auth_user_missing';
  end if;
end;
$users$;

begin;

insert into public.stores(id,owner_user_id,name,activity,currency_code,prevent_negative_stock)
values (:'PHASE15_STORE_ID'::uuid,:'PHASE15_OWNER_ID'::uuid,
  'PHASE15 isolated identity fixture','grocery','YER',true);

insert into public.store_memberships(store_id,user_id,role,status)
values
  (:'PHASE15_STORE_ID'::uuid,:'PHASE15_MANAGER_ID'::uuid,'manager','active'),
  (:'PHASE15_STORE_ID'::uuid,:'PHASE15_CASHIER_ID'::uuid,'cashier','active'),
  (:'PHASE15_STORE_ID'::uuid,:'PHASE15_SUSPENDED_ID'::uuid,'cashier','suspended'),
  (:'PHASE15_STORE_ID'::uuid,:'PHASE15_BLOCKED_ID'::uuid,'cashier','active');

insert into public.app_admins(user_id)
values (:'PHASE15_ADMIN_ID'::uuid)
on conflict (user_id) do nothing;

update public.account_access
set status='blocked',updated_at=now()
where user_id=:'PHASE15_BLOCKED_ID'::uuid;

insert into public.products(id,store_id,name,quantity,unit,stock_value,last_known_cost,retail_price,wholesale_price)
values (:'PHASE15_PRODUCT_ID'::uuid,:'PHASE15_STORE_ID'::uuid,
  'PHASE15 identity probe',1,'piece',100,100,150,120);

insert into public.operation_requests(
  store_id,idempotency_key,operation_type,request_hash,status,created_by,completed_at
)
values (
  :'PHASE15_STORE_ID'::uuid,'phase15-operation-probe','sale',
  'phase15-test-hash','completed',:'PHASE15_OWNER_ID'::uuid,now()
);

insert into public.audit_logs(
  store_id,actor_user_id,action,entity_type,entity_id,reason,details,idempotency_key
)
values (
  :'PHASE15_STORE_ID'::uuid,:'PHASE15_OWNER_ID'::uuid,
  'phase15_probe','product',:'PHASE15_PRODUCT_ID'::uuid,
  'isolated identity test','{"test_only":true}'::jsonb,'phase15-audit-probe'
);

-- A private synthetic object allows the role matrix to verify effective
-- Storage RLS visibility. No production bucket or object is referenced.
insert into storage.buckets(id,name,public)
values ('phase15-private-test','phase15-private-test',false)
on conflict (id) do update set public=false;

insert into storage.objects(bucket_id,name)
values ('phase15-private-test','phase15-private-probe.txt')
on conflict (bucket_id,name) do nothing;

commit;

select format('PHASE15_FIXTURES status=prepared store_id=%s product_id=%s',
  :'PHASE15_STORE_ID',:'PHASE15_PRODUCT_ID') as result;
